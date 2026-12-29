import test from 'node:test'
import assert from 'node:assert/strict'
import { filterPlayback } from './playback.mjs'
import { formatStreams } from './shortlist.mjs'

const link = (id, provider='SportsBite') => ({
  url: 'https://example.org/api/manifest.m3u8?url='+id,
  name: '1080p · English · ⚡ Verified',
  description: '⚡ Direct Stream\n🏈 '+provider+' | 📺 ESPN\nAddon: Nuvio',
})
const env = {PLAYLIST_HOST:'example.org'}
test('remove confirmed dead playlists, keep working alternatives and demote inconclusive feeds', async()=>{
  const streams=[link('timeout'),link('missing'),link('gone'),link('ok'),link('other','DaddyLive')]
  const out=await filterPlayback(streams,env,async (addr,options)=>{
    assert.equal(options.redirect,'manual')
    const id=new URL(addr).searchParams.get('url')
    if(id==='timeout')throw new Error('timeout')
    if(id==='ok'||id==='other')return new Response('#EXTM3U\n#EXTINF:6,\na.ts')
    if(addr.endsWith('/a.ts')) return new Response(ts())
    return new Response(null,{status:id==='gone'?410:404})
  })
  assert.deepEqual(out,[streams[3],streams[4],streams[0]])
})
test('do not probe other hosts, unauthorized routes or sources with custom headers',async()=>{
  const other=[{...link('x'),url:'https://example.org.invalid/api/manifest.m3u8'}, {...link('y'),url:'https://example.org/admin'}, {...link('z'),behaviorHints:{proxyHeaders:{request:{Authorization:'test'}}}}]
  let calls=0
  const out=await filterPlayback(other,env,async()=>{calls++})
  assert.equal(calls,0)
  assert.deepEqual(out,other)
})
test('playlist checks never claim Desktop playback',()=>{
 const [s]=formatStreams([link('x','PPV.st')])
 assert.match(s.title,/Playlist/)
 assert.doesNotMatch(s.title,/Verified|✓/)
})
test('slow 404 is demoted immediately and omitted on the next request', async()=>{
  const pending=[],store=new Map()
  const context={waitUntil:task=>pending.push(task),origin:'https://pilot.example',budget:1,
    cache:{match:async key=>store.get(key)?.clone(),put:async (key,res)=>store.set(key,res)}}
  const slow=link('slow'), control={...link('ok','DaddyLive'),description:'Addon: Other'}
  let finish
  const task=new Promise(resolve=>{finish=resolve})
  const fetcher=()=>task
  const first=await filterPlayback([slow,control],env,fetcher,context)
  assert.deepEqual(first,[control,slow])
  finish(new Response(null,{status:404}))
  await Promise.all(pending)
  assert.equal(store.size,1)
  assert.ok(![...store.keys()][0].includes('slow'))
  // The second lookup exercises the cached 404 with the normal request budget.
  delete context.budget
  assert.deepEqual(await filterPlayback([slow,control],env,fetcher,context),[control])
})

function ts() {
  const bytes = new Uint8Array(1024)
  bytes[0]=bytes[188]=bytes[376]=71
  return bytes
}
test('probe at most eight unique URLs in four slots across providers, preserving overflow', async()=>{
  const rows=Array.from({length:10},(_,i)=>link(i,'Provider '+i))
  let active=0, peak=0, calls=0
  const out=await filterPlayback([rows[0],...rows],env,async()=>{
    calls++
    peak=Math.max(peak,++active)
    await new Promise(resolve=>setImmediate(resolve))
    active--
    return new Response(null,{status:410})
  })
  assert.equal(peak,4)
  assert.equal(calls,8)
  assert.deepEqual(out,rows.slice(8))
})
test('a dead URL cannot remove other contexts or labels', async()=>{
  const row=link('x','New Label')
  const others=[{...row,headers:{Referer:'private'}},{...row,drm:'widevine'},
    {...row,proxyHeaders:{request:{}}},{...row,description:'Addon: Other'}]
  const out=await filterPlayback([row,...others],env,async()=>new Response(null,{status:404}))
  assert.deepEqual(out,others)
})
test('one same-origin variant and bounded media prefix, child failures stay fallbacks', async()=>{
  const rows=['bad','gone','good'].map(id=>link(id,'PPV.st'))
  const calls=[]
  const out=await filterPlayback(rows,env,async(addr,opts)=>{
    const url=new URL(addr), id=url.searchParams.get('url')
    calls.push([opts.redirect,url.pathname])
    if(url.pathname==='/api/manifest.m3u8')return new Response('#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1\n/api/manifest?url='+id)
    if(url.pathname==='/api/manifest')return new Response('#EXTM3U\n#EXTINF:4,\n/api/segment?url='+id)
    if(id==='gone')return new Response(null,{status:410})
    return new Response(id==='bad'?'html':ts())
  })
  assert.equal(calls.length,9)
  assert.ok(calls.every(([mode])=>mode==='manual'))
  assert.deepEqual(out,[rows[2],rows[0],rows[1]])
})
test('do not follow unsafe or encrypted media, oversized bodies, or redirects',async()=>{
  for(const response of [
    ...['https://other.test/x.ts','//user@example.org/a.ts','/admin','http://example.org/a.ts',
      '#EXT-X-KEY:METHOD=AES-128\na.ts','#EXT-X-BYTERANGE:1\na.ts'].map(x=>new Response('#EXTM3U\n#EXTINF:4,\n'+x)),
    new Response('#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1\nhttps://other.test/api/manifest'),
    new Response('#EXTM3U\n#EXTINF:4,\na.ts\n'+'x'.repeat(65536)),
    new Response(null,{status:302,headers:{location:'https://other.test/x.ts'}})]) {
    let calls=0
    const row=link('x')
    assert.deepEqual(await filterPlayback([row],env,async()=>{calls++;return response}),[row])
    assert.equal(calls,1)
  }
})
