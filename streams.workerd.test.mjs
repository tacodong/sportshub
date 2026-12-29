import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const { Miniflare, convertV4MiniflareOptions } = createRequire(require.resolve('wrangler/package.json'))('miniflare')

async function worker(t, upstream) {
  const modules = [{type:'ESModule',path:'entry.mjs',contents:`
    import { cachedStreams } from './streams.mjs';
    export default { fetch(request, env, ctx) {
      return cachedStreams(request,ctx,() => env.UPSTREAM.fetch('https://upstream.invalid/streams'));
    }};
  `}]
  for (const path of ['streams.mjs','shortlist.mjs','src/stream-language.js','docs/languages.js']) {
    modules.push({type:'ESModule',path,contents:await readFile(new URL(path,import.meta.url),'utf8')})
  }
  const options = {modules,serviceBindings:{UPSTREAM:upstream},host:'127.0.0.1',cf:false}
  const mf = new Miniflare(convertV4MiniflareOptions ? convertV4MiniflareOptions(options) : options)
  t.after(()=>mf.dispose())
  return async (options, game = 'sh_same') => {
    const res = await mf.dispatchFetch(`http://worker.test/install/stream/tv/${game}.json`,options)
    assert.equal(res.status,200,await res.clone().text())
    return res.json()
  }
}
const response = name => Response.json({streams:[{url:`https://video.test/${name}.mp4`}]})

test('workerd shares one cold lookup for three concurrent requests', async t => {
  let calls = 0
  const get = await worker(t,async()=>{
    calls++
    await new Promise(resolve=>setTimeout(resolve,120))
    return response('same')
  })
  const results = await Promise.all([get(),get(),get()])
  assert.deepEqual(results,Array(3).fill(await response('same').json()))
  assert.equal(calls,1)
  await get(undefined,'sh_other')
  assert.equal(calls,2)
})

test('workerd no-cache performs a new lookup and an older answer cannot replace it', async t => {
  let started, release, calls = 0
  const firstStarted = new Promise(resolve=>{started=resolve})
  const gate = new Promise(resolve=>{release=resolve})
  const get = await worker(t,async()=>{
    if (++calls !== 1) return response('new')
    started()
    await gate
    return response('old')
  })
  const old = get()
  try {
    await firstStarted
    assert.deepEqual(await get({headers:{'cache-control':'no-cache'}}),await response('new').json())
  } finally { release() }
  assert.deepEqual(await old,await response('old').json())
  assert.deepEqual(await get(),await response('new').json())
  assert.equal(calls,2)
})
