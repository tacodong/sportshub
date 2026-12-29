import test from 'node:test'
import assert from 'node:assert/strict'
import { pilotPath, markUnavailable, visibleCards } from './discovery.mjs'

test('admit the single series episode, including encoded delimiters, and reject other paths', () => {
  const base = '/stream/series/sh_A-b'
  for (const suffix of ['', ':1:1', '%3A1%3a1']) {
    assert.equal(pilotPath(base+suffix+'.json'), base+'.json')
  }
  for (const path of [base+':2:1.json','/stream/tv/sh_a:1:1.json','/admin','/catalog/tv/test_channels/foo.json']) {
    assert.equal(pilotPath(path), null)
  }
  for (const path of ['/catalog/tv/live_now.json','/catalog/tv/test_channels/skip=3.json','/artwork/wide/sh_abc.png']) {
    assert.equal(pilotPath(path), path)
  }
})

test('briefly omit a known dead event only, retaining changed sources and surviving cache failures', async () => {
  const saved = new Map()
  const context = {origin:'https://pilot.example', cache:{
    put:async (k,v)=>saved.set(k,v), match:async k=>saved.get(k)
  }}
  const cards = [{id:'sh_old'}, {id:'sh_new'}, {id:'sh_other'}]
  await markUnavailable('/stream/tv/sh_old.json',context)
  const [[key,response]] = saved
  assert.ok(!key.includes('sh_old'))
  assert.equal(response.headers.get('cache-control'),'public, max-age=30')
  assert.deepEqual(await visibleCards(cards,context),cards.slice(1))
  saved.clear()
  assert.deepEqual(await visibleCards(cards,context),cards)
  context.cache.match = async()=>{throw new Error('offline')}
  assert.deepEqual(await visibleCards(cards,context),cards)
})
