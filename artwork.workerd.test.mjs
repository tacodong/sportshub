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
