import test from 'node:test'
import assert from 'node:assert/strict'
import { cachedStreams, FRESH, KEEP } from './streams.mjs'

const link = 'https://cdn.example/live.m3u8?token=secret'
function harness(path='/install-key/stream/tv/sh_game.json') {
  const store = new Map(), pending = []
  const h = {store, pending, at:1_000_000, calls:0, answer:() => ({streams:[{url:link}]}), status:200}
  h.cache = {match:async k => store.get(k)?.clone(), put:async (k,v) => { store.set(k,v) }}
  h.get = async ({url=path, method='GET', headers={}}={}) => {
    const res = await cachedStreams(new Request('https://pilot.example'+url,{method,headers}), {waitUntil:p => pending.push(p)},
      async () => { h.calls++; await h.wait; return Response.json(h.answer(),{status:h.status,headers:{'cache-control':'private, no-store'}}) },
      {cache:h.cache, now:() => h.at})
    return {res, body:await res.json()}
  }
  h.settle = () => Promise.all(pending.splice(0))
  return h
}

test('a second look within the fresh window is served without asking again', async () => {
  const h = harness()
  await h.get()
  h.at += FRESH-1
  const {res,body} = await h.get()
  assert.equal(body.streams[0].url, link)
  assert.equal(res.headers.get('cache-control'), 'private, no-store')
  assert.equal(res.headers.get('access-control-allow-origin'), '*')
  assert.equal(h.calls, 1)
  assert.equal(h.pending.length, 0)
})
test('an older answer is served at once and replaced behind it, once', async () => {
  const h = harness()
  await h.get()
  h.at += FRESH
  h.answer = () => ({streams:[{url:link},{url:link+'2'}]})
  let release
  h.wait = new Promise(resolve => { release = resolve })
  const both = await Promise.all([h.get(),h.get()])
  assert.deepEqual(both.map(b => b.body.streams.length), [1,1])
  release()
  await h.settle()
  assert.equal(h.calls, 2)
  assert.equal((await h.get()).body.streams.length, 2)
})
test('an answer past its limit is never served', async () => {
  const h = harness()
  await h.get()
  h.at += KEEP
  h.answer = () => ({streams:[{url:'https://cdn.example/new.m3u8'}]})
  assert.equal((await h.get()).body.streams[0].url, 'https://cdn.example/new.m3u8')
})
test('empty, failed and refused answers are not kept, nor do they replace a good one', async () => {
  const h = harness()
  h.answer = () => ({streams:[]})
  await h.get(); await h.get()
  assert.equal(h.calls, 2)
  h.status = 404
  assert.equal((await h.get()).res.status, 404)
  assert.equal(h.store.size, 0)
  h.status = 200; h.answer = () => ({streams:[{url:link}]})
  await h.get()
  h.at += FRESH; h.answer = () => ({streams:[]})
  await h.get(); await h.settle()
  assert.equal((await h.get()).body.streams.length, 1)
})
test('a client asking for a new link gets one, and it is kept', async () => {
  const h = harness()
  await h.get()
  h.answer = () => ({streams:[{url:'https://cdn.example/new.m3u8'}]})
  assert.equal((await h.get({headers:{'cache-control':'no-cache'}})).body.streams[0].url, 'https://cdn.example/new.m3u8')
  assert.equal((await h.get()).body.streams[0].url, 'https://cdn.example/new.m3u8')
  assert.equal(h.calls, 2)
})
test('installs do not share answers and the key is only stored hashed', async () => {
  const h = harness()
  await h.get()
  await h.get({url:'/other-key/stream/tv/sh_game.json'})
  assert.equal(h.calls, 2)
  assert.ok([...h.store.keys()].every(k => !k.includes('key/') && !k.includes('sh_game')))
})
test('lists, other methods and a cache outage pass straight through', async () => {
  const h = harness()
  await h.get({url:'/install-key/catalog/tv/live_now.json'})
  await h.get({method:'POST'})
  assert.equal(h.store.size, 0)
  h.cache = {match:async () => { throw Error('down') }, put:async () => { throw Error('down') }}
  assert.equal((await h.get()).body.streams.length, 1)
})
