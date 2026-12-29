// Provider names vary. Only validate plain requests on the configured relay.
function candidate(stream, host) {
  if (!/(?:^|\n)Addon: Nuvio$/.test(stream.description) ||
      stream.headers || stream.proxyHeaders || stream.drm || stream.drmKey ||
      stream.behaviorHints?.headers || stream.behaviorHints?.proxyHeaders) return
  let url
  try { url = new URL(stream.url) } catch { return }
  if (url.protocol === 'https:' && url.hostname === host && !url.port &&
      !url.username && !url.password && url.pathname === '/api/manifest.m3u8') return url.href
}

async function readBody(res, limit, prefix=false) {
  if (!res.body) return
  const reader = res.body.getReader()
  try {
    if (res.status !== 200 || res.headers.has('content-range') ||
        (!prefix && Number(res.headers.get('content-length')) > limit)) return
    const buf = new Uint8Array(limit)
    let size = 0
    while (true) {
      const {value,done} = await reader.read()
      if (done) return buf.subarray(0,size)
      if (!prefix && value.length > limit-size) return
      buf.set(value.subarray(0,limit-size),size)
      size += value.length
      if (prefix && size >= limit) return buf
    }
  } finally { await reader.cancel().catch(()=>{}) }
}

// Sample only a small prefix of one recent clear segment. A stale segment
// cannot prove the whole live feed is gone, so never cache its failures.
async function status(url, fetcher, signal, nested=false) {
  const options = {redirect:'manual',signal}
  const res = await fetcher(url,options)
  if (res.status === 404 || res.status === 410) {
    await res.body?.cancel().catch(()=>{})
    return nested ? 'unknown' : 'dead'
  }
  const bytes = await readBody(res,65536)
  if (!bytes) return 'unknown'
  const text = new TextDecoder().decode(bytes).trim()
  if (!/^#EXTM3U(?:\r?\n|$)/.test(text)) return 'unknown'
  const variant = text.match(/^#EXT-X-STREAM-INF:[^\n]*\n([^#\s][^\r\n]*)/m)
  if (variant) {
    const next = new URL(variant[1],url)
    if (nested || next.origin !== new URL(url).origin || next.username || next.password ||
        !/^\/api\/manifest(?:\.m3u8)?$/.test(next.pathname)) return 'playlist'
    return status(next.href,fetcher,signal,true)
  }
  const parts = [...text.matchAll(/^#EXTINF:([\d.]+)[^\n]*\n(?:#[^\n]*\n)*([^#\s][^\r\n]*)/gm)]
  const part = parts.at(-2) || parts.at(-1)
  if (!part || !(Number(part[1])>0)) return 'unknown'
  if (/^#EXT-X-(?:KEY|BYTERANGE|GAP)\b/m.test(text)) return 'playlist'
  const child = new URL(part[2],url)
  if (child.origin !== new URL(url).origin || child.username || child.password ||
      !/^(?:\/api\/segment|\/.*\.(?:ts|m4s))$/i.test(child.pathname)) return 'playlist'
  const sample = await readBody(await fetcher(child.href,options),1024,true)
  if (!sample) return 'unknown'
  if (sample.length >= 16 && ['styp','moof','ftyp','sidx','emsg'].includes(
      new TextDecoder().decode(sample.subarray(4,8)))) return 'playlist'
  for (let i=0; i+376<sample.length; i++) {
    if (sample[i]===71 && sample[i+188]===71 && sample[i+376]===71) return 'playlist'
  }
  return 'unknown'
}

async function probe(url, fetcher, context, signal) {
  let key
  if (context.cache) {
    const hash = await crypto.subtle.digest('SHA-256',new TextEncoder().encode(url))
    key = context.origin + '/.playback/' + Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,'0')).join('')
    const cached = await context.cache.match(key).catch(()=>null)
    if (cached) return 'dead'
  }
  const result = await status(url,fetcher,signal)
  if (result === 'dead' && key) {
    await context.cache.put(key,new Response('dead',{headers:{'cache-control':'public, max-age=30'}})).catch(()=>{})
  }
  return result
}

export async function filterPlayback(streams, env, fetcher=fetch, context={}) {
  const requests = streams.map(s => candidate(s,env.PLAYLIST_HOST))
  const queue = [...new Set(requests.filter(Boolean))].slice(0,8)
  if (!queue.length) return streams
  const results = new Map()
  const signal = AbortSignal.timeout(6000)
  async function worker() {
    while (queue.length && !signal.aborted) {
      const url = queue.shift()
      const result = await probe(url,fetcher,context,signal).catch(()=>'unknown')
      results.set(url,result)
      if (result === 'dead') streams.forEach((stream,i)=>{if (requests[i] === url) context.health?.dead(stream)})
    }
  }
  const done = context.health?.begin()
  const complete = Promise.all(Array.from({length:Math.min(4,queue.length)},worker)).finally(()=>done?.())
  context.waitUntil?.(complete)
  let timer
  await Promise.race([complete,new Promise(resolve=>{timer=setTimeout(resolve,context.budget ?? 900)})])
  clearTimeout(timer)
  const available = [], backups = []
  streams.forEach((s,i) => {
    const result = results.get(requests[i])
    if (result === 'dead') return
    if (requests[i] && result !== 'playlist') backups.push(s)
    else available.push(s)
  })
  return available.concat(backups)
}
