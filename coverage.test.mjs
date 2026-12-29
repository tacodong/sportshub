import test from 'node:test'
import assert from 'node:assert/strict'
import {catalogs, extendManifest, sportsRoute, sportsPage, completeLive, browserLinks} from './coverage.mjs'

const env = {SPORTS_MANIFEST_URL:'https://example.org/private/manifest.json'}
const rows = ['live','networks','replays','upcoming','replays_football'].map(name =>
  ({type:'tv',id:'abc.nuvio_sports_'+name,extra:[{name:'skip'}]}))

test('mirror only native rows and keep the ranked live catalog first', async () => {
  const data = {catalogs:[{id:'live_now'}]}
  const map = await catalogs(env, async () => Response.json({catalogs:[...rows,{type:'tv',id:'movies'}]}))
  extendManifest(data,map)
  assert.deepEqual(data.catalogs.map(r=>r.id),['live_now',...rows.slice(1).map(r=>r.id.split('.')[1])])
  assert.deepEqual(data.idPrefixes,['sh_', 'nuvio_sport_'])
  const page = await sportsPage(env,sportsRoute('/catalog/tv/nuvio_sports_networks/skip=100&search=Sky%20Sports.json'),async url=>{
    assert.equal(url,'https://example.org/private/catalog/tv/abc.nuvio_sports_networks/skip=100&search=Sky%20Sports.json')
    return Response.json({metas:[]})
  })
  assert.deepEqual(page,{metas:[]})
  const replay = sportsRoute('/catalog/tv/nuvio_sports_replays_football_this_week.json')
  await sportsPage(env,replay,async url=>{
    assert.equal(url,'https://example.org/private/catalog/tv/abc.nuvio_sports_replays_football_this_week.json')
    return Response.json({metas:[]})
  })
  assert.equal(await sportsPage(env,{...replay,id:'nuvio_sports_replays_football_unknown'}),null)
  assert.ok(sportsRoute('/catalog/tv/nuvio_sports_replays_motorsport_f1.json'))
  await assert.rejects(catalogs({SPORTS_MANIFEST_URL:'https://example.org/other/manifest.json'},async()=>Response.json({catalogs:[]})))
})

test('preserve episode IDs and reject traversal or unrelated paths', () => {
  assert.equal(sportsRoute('/stream/series/nuvio_sport_sf_1:hub_1%3A1.json').path,'stream/series/nuvio_sport_sf_1%3Ahub_1%3A1.json')
  for (const p of ['stream/tv/nuvio_sport_%2Fadmin','meta/tv/nuvio_sport_%252f','catalog/tv/live_now/skip=-1','catalog/tv/live_now/url=x','stream/movie/tt123'])
    assert.equal(sportsRoute('/'+p+'.json'),undefined)
})

test('keep unknown competitions once without mixing networks or promos into live', () => {
  const game = {id:'nuvio_sport_unknown',name:'🔴 LIVE: Exhibition'}
  const old = {id:'sh_old'}
  const items = [game, game, {...game,id:'nuvio_sport_old'}, {...game,id:'nuvio_sport_ch_1'}, {...game,id:'nuvio_sport_ad',externalUrl:'https://example.org'}]
  assert.deepEqual(completeLive([old],items,()=>({sources:[{provider:'NUVIO',id:'nuvio_sport_old'}]}),x=>x),[old,game])
})

test('carry browser playback through with its metadata and exclude promotions', () => {
  const link = {externalUrl:'https://example.org/watch',behaviorHints:{notWebReady:true}}
  assert.deepEqual(browserLinks([link,{...link,name:'Support Us'},{externalUrl:'javascript:void(0)'}]),[link])
})

test('an error reported as a stream row is not a stream', async () => {
  const error = {name:'[❌] AIOStreams',description:'Rate Limit Exceeded',externalUrl:'https://example.org/help'}
  const good = {name:'🌐',url:'https://example.org/live.m3u8'}
  const route = sportsRoute('/stream/tv/nuvio_sport_game.json')
  const read = streams => sportsPage(env,route,async()=>Response.json({streams}))
  assert.deepEqual((await read([error])).streams,[])
  assert.deepEqual((await read([error,good])).streams,[good])
})

test('the live supplement returns a last-good snapshot before a blocked lookup completes', async () => {
  const { liveSupplement } = await import('./coverage.mjs')
  const pending = [], ctx = {waitUntil:p=>pending.push(p)}
  const route = sportsRoute('/catalog/tv/live_now.json')
  const first = {metas:[{id:'nuvio_sport_first'}]}, next = {metas:[{id:'nuvio_sport_next'}]}
  assert.deepEqual(await liveSupplement(env,route,ctx,async()=>first,10),first)
  let release
  const blocked = new Promise(resolve=>{release=resolve})
  assert.deepEqual(await liveSupplement(env,route,ctx,()=>blocked,10),first)
  release(next)
  await Promise.all(pending)
  assert.deepEqual(await liveSupplement(env,route,ctx,async()=>{throw Error('offline')},10),next)
  const other = sportsRoute('/catalog/tv/live_now/genre=tennis.json')
  assert.equal(await liveSupplement(env,other,ctx,async()=>null,10),null)
})

test('only explicit season-and-episode markers exclude uncertain native live cards', () => {
  const names = ['Maine Cabin Masters S13, E10', "Harlan Coben's Final Twist S2, E12 • Finale",
    'Saturday Night Live (SNL USA)', 'Live PD: Greatest Shifts S3, E16', 'WWE RAW #1753', 'Unknown Cup']
  const items = names.map((name,i)=>({id:'nuvio_sport_'+i,name:'LIVE: '+name}))
  assert.deepEqual(completeLive([],items,()=>null,x=>x),[items[2],items[4],items[5]])
})
