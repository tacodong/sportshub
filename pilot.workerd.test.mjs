import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { makeId } from './src/index.js'

const require = createRequire(import.meta.url)
const dev = createRequire(require.resolve('wrangler/package.json'))
const { Miniflare, convertV4MiniflareOptions } = dev('miniflare')
const { build, stop } = dev('esbuild')

async function pilotBundle() {
  const dir = fileURLToPath(new URL('.',import.meta.url))
  try {
    const buildResult = await build({bundle:true,format:'esm',write:false,stdin:{resolveDir:dir,contents:`
      import pilot from './pilot.mjs';
      export default { async fetch(request, env) {
        const pending = [];
        const response = await pilot.fetch(request,env,{waitUntil:task=>pending.push(task)});
        await Promise.all(pending);
        return response;
      }};
    `},plugins:[{name:'artwork-assets',setup(plugin) {
      plugin.onResolve({filter:/\.wasm$/},()=>({path:'./resvg.wasm',external:true}))
      plugin.onResolve({filter:/\.ttf$/},()=>({path:'./artwork.ttf',external:true}))
    }}]})
    return [
      {type:'ESModule',path:'entry.mjs',contents:buildResult.outputFiles[0].text},
      {type:'CompiledWasm',path:'resvg.wasm',contents:await readFile(require.resolve('@resvg/resvg-wasm/index_bg.wasm'))},
      {type:'Data',path:'artwork.ttf',contents:await readFile(new URL('./assets/AtkinsonHyperlegibleNext.ttf',import.meta.url))}
    ]
  } finally { await stop() }
}

test('the pilot checks the install key before sharing rendered PNG artwork', async t => {
  const options = {host:'127.0.0.1',cf:false,modules:await pilotBundle(),
    bindings:{INSTALL_KEY:'fixture-key',AIOSTREAMS_MANIFEST_URL:'https://upstream.invalid/manifest.json'},
    outboundService:()=>{throw Error('Artwork attempted outbound I/O')}}
  const mf = new Miniflare(convertV4MiniflareOptions ? convertV4MiniflareOptions(options) : options)
  t.after(()=>mf.dispose())
  const game = makeId({name:'Home vs Away',sport:'basketball',sourceIds:[]})
  const fetchPng = key=>mf.dispatchFetch(`http://worker.test/${key}/artwork/wide/${game}.png`)
  assert.equal((await fetchPng('wrong')).status,404)
  const rendered = await fetchPng('fixture-key')
  assert.equal(rendered.status,200,await rendered.clone().text())
  assert.equal(rendered.headers.get('content-type'),'image/png')
  assert.equal(rendered.headers.get('x-sporthub-artwork-cache'),'MISS')
  const cached = await fetchPng('fixture-key')
  assert.equal(cached.headers.get('x-sporthub-artwork-cache'),'HIT')
  assert.deepEqual(await cached.bytes(),await rendered.bytes())
  assert.equal((await fetchPng('wrong')).status,404)
})

test('Live Now removes supplemented cards only after a conclusive empty play lookup', async t => {
  const names = ['WWE RAW #1753','WWE NXT #870','Saturday Night Live (SNL USA)','Maine Cabin Masters S13, E10',
    ...Array.from({length:18},(_,i)=>`Unknown Cup ${i}`)]
  const items = names.map((name,i)=>({id:'nuvio_sport_fixture_'+i,name:'LIVE: '+name}))
  const options = {host:'127.0.0.1',cf:false,modules:await pilotBundle(),
    bindings:{INSTALL_KEY:'fixture-key',AIOSTREAMS_MANIFEST_URL:'https://aio.invalid/manifest.json',
      SPORTS_MANIFEST_URL:'https://native.invalid/manifest.json',SPORTHUB_POSTED_SCHEDULES:'false'},
    outboundService:request=>{
      const {hostname,pathname} = new URL(request.url)
      if (hostname === 'aio.invalid') return Response.json({catalogs:[]})
      if (hostname !== 'native.invalid') return Response.json({events:[]})
      if (pathname === '/manifest.json') return Response.json({catalogs:['live','networks','replays']
        .map(id=>({type:'tv',id:'nuvio_sports_'+id}))})
      if (pathname.startsWith('/catalog/')) return Response.json({metas:items})
      if (pathname.endsWith('_1.json')) return new Response(null,{status:503})
      return Response.json({streams:[]})
    }}
  const mf = new Miniflare(convertV4MiniflareOptions ? convertV4MiniflareOptions(options) : options)
  t.after(()=>mf.dispose())
  const get = async path => {
    const res = await mf.dispatchFetch('http://worker.test/fixture-key/'+path+'.json')
    assert.equal(res.status,200,await res.clone().text())
    return res.json()
  }
  const {metas} = await get('catalog/tv/live_now')
  const matching = (cards, text) => cards.find(card=>card.name.includes(text))
  assert.ok(matching(metas,'Saturday Night Live'))
  assert.ok(!matching(metas,'Maine Cabin Masters'))
  for (const text of ['WWE RAW','WWE NXT','Unknown Cup 17']) {
    const card = matching(metas,text)
    assert.ok(card,text)
    assert.deepEqual((await get('stream/tv/'+card.id)).streams,[])
  }
  const next = (await get('catalog/tv/live_now')).metas
  assert.ok(!matching(next,'WWE RAW'))
  assert.ok(!matching(next,'Unknown Cup 17'))
  assert.ok(matching(next,'WWE NXT'))
  assert.ok(matching(next,'Saturday Night Live'))
})
