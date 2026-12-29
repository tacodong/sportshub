import test from 'node:test'
import assert from 'node:assert/strict'
import { inspect, enrich, warm } from './quality.mjs'

const url = 'https://cdn.example/game/master.m3u8?token=secret'
const request = {url, headers:[], key:url}
const master = '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=3000000,RESOLUTION=1280x720\nlow.m3u8\n#EXT-X-STREAM-INF:CODECS="avc,mp4",BANDWIDTH=9780000,AVERAGE-BANDWIDTH=7830000,RESOLUTION=1920x1080,FRAME-RATE=24.000\nhigh.m3u8'
const media = '#EXTM3U\n#EXTINF:4.0,\na.ts\n#EXTINF:2,\nb.ts'
const segment = new Uint8Array(827952)
segment[0] = segment[188] = segment[376] = 71
const fetchPair = (pl,body) => async addr => new Response(addr === url ? pl : body)
test('advertised quality stays on one variant with the advertised FPS', async () => {
  const q = await inspect(request, async addr => { assert.equal(addr,url); return new Response(master) })
  assert.deepEqual(q.quality,{height:1080,fps:24,bitrate:7830000,bitrateType:'avg',adaptive:true})
  assert.equal(q.state,'verified')
  assert.equal((await inspect(request,fetchPair(master.replace('AVERAGE-BANDWIDTH=7830000,','')))).quality.bitrateType,'peak')
})
test('sample one complete media segment using its duration, not network speed', async () => {
  const q = await inspect(request,fetchPair(media,segment))
  assert.equal(q.quality.bitrate,1655904)
  assert.equal(q.quality.bitrateType,'sample')
})
test('never follow cross-origin segments, redirects or partial data', async () => {
  for (const link of ['https://other.example/x.ts','http://cdn.example/x.ts','//other.example/x.ts']) {
    let calls=0
    const res=await inspect(request,async()=>{calls++;return new Response(media.replace('a.ts',link))})
    assert.equal(calls,1)
    assert.ok(!res.quality?.bitrate)
  }
  for (const bad of [new Response('html'),new Response(segment,{status:206}),new Response(null,{status:302})]) {
    const res=await inspect(request,async (addr,opts)=>{assert.equal(opts.redirect,'manual');return addr===url?new Response(media):bad})
    assert.ok(!res.quality?.bitrate)
  }
})
function harness() {
  const store=new Map(), pending=[]
  const cache={match:async k=>store.get(k)?.clone(),put:async(k,v)=>store.set(k,v)}
  const ctx={waitUntil:task=>pending.push(task)}
  return {cache,ctx,store,pending,origin:'https://pilot.example',event:'private-event',fetcher:fetchPair(master)}
}
test('cold response never waits for network, cache stores no URLs and refreshes stale results', async () => {
  const h=harness()
  let release
  h.fetcher=()=>new Promise(resolve=>{release=resolve})
  const first=await enrich([request],h)
  assert.equal(first.size,0)
  release(new Response(master))
  await Promise.all(h.pending)
  for(const [key,response] of h.store) assert.doesNotMatch(key+await response.clone().text(),/secret|private-event|cdn.example/)
  const next=await enrich([request],h)
  assert.equal(next.get(url).quality.fps,24)
  assert.equal(h.pending.length,1)
  const stale=await enrich([request],{...h,now:Date.now()+100000,fetcher:fetchPair(media,segment)})
  assert.equal(stale.get(url).quality.fps,24)
  await Promise.all(h.pending)
  assert.equal((await enrich([request],h)).get(url).quality.bitrateType,'sample')
})
test('cache outage leaves links available and prewarming coalesces', async () => {
  const h=harness()
  let calls=0
  await warm(h,async()=>{calls++})
  await warm(h,async()=>{calls++})
  assert.equal(calls,1)
  h.cache.match=async()=>{throw Error('offline')}
  assert.equal((await enrich([request],h)).size,0)
  await Promise.all(h.pending)
})

test('invalid responses leave playback alone, explicit HLS removals expire', async () => {
  assert.equal(await inspect(request,fetchPair('not HLS')),undefined)
  const h=harness()
  h.fetcher=async()=>new Response(null,{status:410})
  await enrich([request],h)
  await Promise.all(h.pending)
  assert.equal((await enrich([request],h)).get(url).state,'dead')
  const retry=await enrich([request],{...h,now:Date.now()+31000,fetcher:fetchPair(master)})
  assert.equal(retry.size,0)
  await Promise.all(h.pending)
  assert.equal((await enrich([request],h)).get(url).state,'verified')
})

test('bounded batches cover later requests and never merge different headers', async () => {
  const h=harness()
  const requests=Array.from({length:11},(_,i)=>({...request,key:url+i,headers:[['referer','https://example.org/'+i]]}))
  await enrich(requests,h)
  await Promise.all(h.pending)
  assert.equal((await enrich(requests,h)).size,8)
  await Promise.all(h.pending)
  assert.equal((await enrich(requests,h)).size,11)
})

test('do not sample encrypted, byte-range or oversized segments', async () => {
  for (const tag of ['#EXT-X-KEY:METHOD=AES-128','#EXT-X-BYTERANGE:400@0']) {
    let count=0
    const result=await inspect(request,async()=>{count++;return new Response(media.replace('#EXTM3U','#EXTM3U\n'+tag))})
    assert.equal(count,1)
    assert.ok(!result.quality.bitrate)
  }
  const result=await inspect(request,async addr=>addr===url?new Response(media):new Response(segment,{headers:{'content-length':'99999999'}}))
  assert.ok(!result.quality.bitrate)
})
