// Finding a game's streams takes seconds. Keep each non-empty answer at the
// edge for a few minutes: serve it at once and look again behind it.
export const FRESH = 30_000
export const KEEP = 300_000

// The pathname holds the install key, so installs never share an answer and a
// wrong key never finds one. Only its hash is stored.
async function cacheKey(url) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(url.pathname))
  return url.origin + '/.streams/v1/' + Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2,'0')).join('')
}

const refreshing = new Set()

export async function cachedStreams(request, ctx, lookup, {cache = globalThis.caches?.default, now = Date.now} = {}) {
  const url = new URL(request.url)
  if (!cache || request.method !== 'GET' || !/^\/[^/]+\/stream\/.+\.json$/.test(url.pathname)) return lookup()
  const key = await cacheKey(url)

  async function look() {
    const response = await lookup()
    if (response.status !== 200) return response
    const text = await response.text()
    let found = false
    try { found = JSON.parse(text).streams?.length > 0 } catch { /* Pass it on, but never keep it. */ }
    // An empty answer is not kept: streams appear around the start.
    if (found) await cache.put(key, new Response(text, {headers:{
      'content-type':'application/json', 'cache-control':`public, max-age=${KEEP/1000}`, 'x-found-at':String(now())
    }})).catch(() => {})
    return new Response(text, {status:response.status, headers:response.headers})
  }

  // A client whose link stopped working asks for a new one.
  if (/no-cache|no-store/i.test(request.headers.get('cache-control') || '')) return look()
  const saved = await cache.match(key).catch(() => null)
  const age = saved ? now() - Number(saved.headers.get('x-found-at')) : Infinity
  if (!(age >= 0 && age < KEEP)) return look()
  if (age >= FRESH && !refreshing.has(key)) {
    refreshing.add(key)
    ctx.waitUntil(look().catch(() => {}).finally(() => refreshing.delete(key)))
  }
  return new Response(await saved.text(), {headers:{
    'content-type':'application/json', 'access-control-allow-origin':'*', 'cache-control':'private, no-store'
  }})
}
