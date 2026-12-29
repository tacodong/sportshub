import { playbackKey } from './shortlist.mjs'

// Serve a saved answer immediately and refresh it behind the response.
export const FRESH = 30_000
export const KEEP = 300_000
const PARTIAL = 2000

async function hash(value) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))
  return Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2,'0')).join('')
}

const refreshing = new Set()
const retained = {'content-type':'application/json','cache-control':`public, max-age=${KEEP/1000}`}
const client = {'content-type':'application/json','access-control-allow-origin':'*','cache-control':'private, no-store'}

export async function cachedStreams(request, ctx, lookup, {cache = globalThis.caches?.default, now = Date.now} = {}) {
  const url = new URL(request.url)
  if (!cache || request.method !== 'GET' || !/^\/[^/]+\/stream\/.+\.json$/.test(url.pathname)) return lookup()
  // Hash the whole path, including the install key, to keep installs separate.
  const key = url.origin + '/.streams/v2/' + await hash(url.pathname)

  async function look() {
    const dead = new Set()
    let incomplete = false, pending = 0, marker, writes = Promise.resolve()
    const health = {
      incomplete:()=>{incomplete=true},
      begin:()=>{pending++; return ()=>{pending--}},
      dead:stream=>{
        const id = playbackKey(stream)
        if (typeof id !== 'string' || dead.has(id)) return
        dead.add(id)
        if (marker) remember()
      }
    }
    // A late failure updates only this generation. It cannot overwrite a
    // newer list, or be lost if the cache put and the probe finish together.
    function remember() {
      writes = writes.then(async ()=>{
        const removed = await Promise.all([...dead].map(hash))
        await cache.put(marker,Response.json(removed,{headers:retained}))
      }).catch(()=>{})
      ctx.waitUntil(writes)
    }
    const response = await lookup(health)
    if (response.status !== 200) return response
    let text = await response.text(), data
    try { data = JSON.parse(text) } catch { /* Pass it on, but never keep it. */ }
    if (Array.isArray(data?.streams) && data.streams.length) {
      const original = data.streams
      const prune = () => { data.streams = original.filter(stream=>!dead.has(playbackKey(stream))); return JSON.stringify(data) }
      text = prune()
      if (data.streams.length) {
        const generation = pending ? crypto.randomUUID() : ''
        if (generation) marker = key+'/'+generation
        await cache.put(key,new Response(text,{headers:{...retained,'x-found-at':String(now()),
          'x-partial':String(incomplete || pending > 0),'x-health':generation}})).catch(()=>{})
        text = prune()
      }
    }
    return new Response(text,{status:response.status,headers:response.headers})
  }

  if (/no-cache|no-store/i.test(request.headers.get('cache-control') || '')) return look()
  const saved = await cache.match(key).catch(()=>null)
  const age = saved ? now()-Number(saved.headers.get('x-found-at')) : Infinity
  if (!(age >= 0 && age < KEEP)) return look()
  let text = await saved.text()
  const generation = saved.headers.get('x-health')
  if (generation) {
    const removed = new Set(await cache.match(key+'/'+generation).then(r=>r?.json()).catch(()=>[]) || [])
    if (removed.size) {
      const data = JSON.parse(text)
      const ids = await Promise.all(data.streams.map(stream=>hash(playbackKey(stream))))
      data.streams = data.streams.filter((_,i)=>!removed.has(ids[i]))
      if (!data.streams.length) return look()
      text = JSON.stringify(data)
    }
  }
  if (age >= (saved.headers.get('x-partial') === 'true' ? PARTIAL : FRESH) && !refreshing.has(key)) {
    refreshing.add(key)
    ctx.waitUntil(look().catch(()=>{}).finally(()=>refreshing.delete(key)))
  }
  return new Response(text,{headers:client})
}
