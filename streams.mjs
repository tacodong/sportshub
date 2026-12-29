import { playbackKey } from './shortlist.mjs'

// Serve a saved answer immediately and refresh it behind the response.
export const FRESH = 30_000
export const KEEP = 300_000
// Long enough that reopening a game doesn't push providers into rate limits.
const PARTIAL = 10_000

async function hash(value) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))
  return Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2,'0')).join('')
}

const inflight = new Map()
const MAX_LOOKUP = 45000
const retained = {'content-type':'application/json','cache-control':`public, max-age=${KEEP/1000}`}
const reply = ({text,status,headers}) => new Response(text,{status,headers})
const client = {'content-type':'application/json','access-control-allow-origin':'*','cache-control':'private, no-store'}

export async function cachedStreams(request, ctx, lookup, {cache = globalThis.caches?.default, now = Date.now} = {}) {
  const url = new URL(request.url)
  if (!cache || request.method !== 'GET' || !/^\/[^/]+\/stream\/.+\.json$/.test(url.pathname)) return lookup()
  // Hash the whole path, including the install key, to keep installs separate.
  const key = url.origin + '/.streams/v2/' + await hash(url.pathname)

  async function look(isCurrent) {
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
      if (data.streams.length && isCurrent()) {
        const generation = pending ? crypto.randomUUID() : ''
        if (generation) marker = key+'/'+generation
        await cache.put(key,new Response(text,{headers:{...retained,'x-found-at':String(now()),
          'x-partial':String(incomplete || pending > 0),'x-health':generation}})).catch(()=>{})
        text = prune()
      }
    }
    return new Response(text,{status:response.status,headers:response.headers})
  }

  async function shared(bypass = false) {
    let entry = inflight.get(key)
    if (!bypass && entry && entry.until > now()) {
      // Do not await the owner's I/O or consume its Response. Each follower
      // uses its own timer and reads only a serialized result from the isolate.
      while (!entry.result && !entry.failed && entry.until > now()) {
        await new Promise(resolve=>setTimeout(resolve,40))
      }
      if (entry.result) return reply(entry.result)
      if (entry.failed) throw Error('Stream lookup failed')
      return shared()
    }
    entry = {until:now()+MAX_LOOKUP}
    inflight.set(key,entry)
    const current = ()=>inflight.get(key) === entry
    const task = (async()=>{
      try {
        const res = await look(current)
        entry.result = {text:res.body ? await res.text() : null, status:res.status, headers:[...res.headers]}
        return reply(entry.result)
      } catch (error) {
        entry.failed = true
        throw error
      } finally {
        if (current()) inflight.delete(key)
      }
    })()
    ctx.waitUntil(task.then(()=>{},()=>{}))
    return task
  }

  if (/no-cache|no-store/i.test(request.headers.get('cache-control') || '')) return shared(true)
  const saved = await cache.match(key).catch(()=>null)
  const age = saved ? now()-Number(saved.headers.get('x-found-at')) : Infinity
  if (!(age >= 0 && age < KEEP)) return shared()
  let text = await saved.text()
  const generation = saved.headers.get('x-health')
  if (generation) {
    const removed = new Set(await cache.match(key+'/'+generation).then(r=>r?.json()).catch(()=>[]) || [])
    if (removed.size) {
      const data = JSON.parse(text)
      const ids = await Promise.all(data.streams.map(stream=>hash(playbackKey(stream))))
      data.streams = data.streams.filter((_,i)=>!removed.has(ids[i]))
      if (!data.streams.length) return shared()
      text = JSON.stringify(data)
    }
  }
  if (age >= (saved.headers.get('x-partial') === 'true' ? PARTIAL : FRESH) && !inflight.has(key)) {
    ctx.waitUntil(shared().catch(()=>{}))
  }
  return new Response(text,{headers:client})
}
