// Exercise the configured relay and optional secondary discovery.
import assert from 'node:assert/strict'
import { rankStreams } from './src/stream-quality.js'
import { formatStreams } from './shortlist.mjs'
const request = {'Sec-Fetch-Mode':'cors','Sec-Fetch-Site':'cross-site','Sec-Fetch-Dest':'empty'}
async function check(host, headers, count) {
  const stream = {url:'https://'+host+'/api/manifest.m3u8',name:'🌐',
    title:'RoxieStreams\n📺 Quality: 1080p 59.94 fps · ~8.22 Mbps',behaviorHints:{proxyHeaders:{request:headers}}}
  let seen
  const rows = await rankStreams([{stream,provider:'Nuvio'}],{playlistHost:'relay.test',qualityCache:async requests=>{
    seen = requests.length
    return new Map()
  }})
  assert.equal(seen,count)
  const [row] = formatStreams(rows)
  assert.equal(row.title,'1080p · 59.94 fps · ~8.22 Mbps')
  assert.deepEqual(row.behaviorHints,stream.behaviorHints)
}
await check('relay.test',request,1)
await check('relay.test',{...request,Cookie:'ignored'},0)
await check('relay.test',{...request,'Sec-Fetch-Mode':'navigate'},0)
await check('nuviosports.xyz',request,0)

// Fast discovery must include an enabled second provider before the user
// opens a game. A shared Worker's original key must not inherit its secrets.
import { directEnv } from './direct.mjs'
import { discoverLiveEvents } from './src/provider-discovery.js'
for (const SPORTHUB_PROFILE of ['single','multi']) for (const enabled of [false,true]) {
  const seen = []
  const env = directEnv({SPORTHUB_PROFILE,
    DIRECT_SPORTS_URL:'https://native.test/manifest.json',
    DIRECT_NEBULA_URL:enabled ? 'https://nebula.test/manifest.json' : undefined,
    FETCH_AIOSTREAMS:async url=>{
      seen.push(new URL(url).hostname)
      return Response.json({metas:[]})
    }
  })
  await discoverLiveEvents(env,true,false)
  assert.deepEqual(seen.sort(),enabled ? ['native.test','nebula.test'] : ['native.test'])
}
