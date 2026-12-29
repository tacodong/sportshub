import test from 'node:test'
import assert from 'node:assert/strict'
import {directEnv, nativeStreams, published} from './direct.mjs'

const native = 'https://native.test/key/manifest.json'
const nebula = 'https://other.test/key/manifest.json'

test('direct discovery has no dependency on wrapper secrets and saved IDs stay scoped',()=>{
  const env = directEnv({DIRECT_SPORTS_URL:native,DIRECT_NEBULA_URL:nebula,AIOSTREAMS_MANIFEST_URL:'old',SPORTS_MANIFEST_URL:'old'})
  assert.equal(env.AIOSTREAMS_MANIFEST_URL,native)
  assert.equal(env.SPORTS_MANIFEST_URL,native)
  assert.equal(env.directSource('NUVIO','nuvio_sport_123'),native)
  assert.equal(env.directSource('NEBULA','streamed:match-1'),nebula)
  assert.equal(env.directCatalog('NEBULA','streamed-events-live-now'),nebula)
  assert.equal(env.directCatalog('PP','pp-live-now'),undefined)
  assert.equal(env.directSource('NUVIO','nuvio_sport_../admin'),undefined)
  assert.equal(env.directSource('NEBULA','nuvio_sport_123'),undefined)
  assert.equal(directEnv({DIRECT_SPORTS_URL:native}).directSource('NEBULA','streamed:1'),undefined)
  assert.throws(()=>directEnv({DIRECT_SPORTS_URL:'http://localhost/manifest.json'}))
  const old = {SPORTS_MANIFEST_URL:'old'}
  assert.equal(directEnv(old),old)
})
test('native publication requires the full contract and retains unknown-quality feeds',()=>{
  assert.throws(()=>published(new Map()))
  const row={url:'https://example.org/SD/media',behaviorHints:{notWebReady:true}}
  assert.deepEqual(nativeStreams([row,{name:'SD'},{title:'480p'},{name:'Support Us'},null]),[row])
})

test('publish only the original catalogs, keep hidden replay filters and reuse manifest',async()=>{
  const {catalogs,sportsPage,sportsRoute} = await import('./coverage.mjs')
  const names = 'live networks replays replays_football replays_motorsport replays_baseball replays_basketball replays_tennis replays_hockey replays_american_football football basketball motorsport hockey baseball mma golf tennis american_football college other upcoming replays_rugby cricket rugby darts'
  const rows = (names+' replays_football_today').split(' ').map(s=>({type:'tv',id:'nuvio_sports_'+s}))
  const env = directEnv({DIRECT_SPORTS_URL:native})
  const seen=[]
  const get=async url=>{
    seen.push(url)
    return Response.json(url===native ? {catalogs:rows} : {metas:[]})
  }
  assert.deepEqual([...(await catalogs(env,get)).keys()],rows.slice(0,-1).map(r=>r.id))
  await sportsPage(env,sportsRoute('/catalog/tv/nuvio_sports_replays_football_today.json'),get)
  assert.deepEqual(seen,[native,'https://native.test/key/catalog/tv/nuvio_sports_replays_football_today.json'])
})

test('a shared deployment keeps the previous installation on its own backend',()=>{
  const env={INSTALL_KEY:'previous',DIRECT_INSTALL_KEY:'pilot',DIRECT_SPORTS_URL:native,AIOSTREAMS_MANIFEST_URL:'wrapper'}
  for (const path of ['/previous/manifest.json','/pilot-extra/manifest.json','/manifest.json'])
    assert.equal(directEnv(env,path),env)
  const pilot=directEnv(env,'/pilot/manifest.json')
  assert.equal(pilot.INSTALL_KEY,'pilot')
  assert.equal(pilot.SPORTS_MANIFEST_URL,native)
  assert.equal(env.INSTALL_KEY,'previous')
})
