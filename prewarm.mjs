import { fetchStreams, parseId } from './src/index.js'
import { enrich, warm } from './quality.mjs'

function options(event, url, ctx) {
  return {origin:url.origin, event, ctx, cache:globalThis.caches.default}
}

export function qualityContext(url, env, ctx, health) {
  const id = url.pathname.match(/^\/stream\/(?:tv|series)\/(sh_[\w-]+)\.json$/)?.[1]
  if (!id || !globalThis.caches?.default) return env
  return {...env, streamHealth:health, qualityCache: (requests,onDead) => enrich(requests, {...options(id,url,ctx),health,onDead})}
}

// Warm one rotating catalog card or the selected game's known sources.
// Do not repeat schedule discovery or retain any returned playback URLs.
export function prewarm(data, url, env, ctx) {
  if (!globalThis.caches?.default) return
  const cards = data.meta ? [data.meta] : data.metas
  if (!cards?.length) return
  const card = cards[Math.floor(Date.now()/60000) % cards.length]
  const sources = parseId(card.id)?.sources?.filter(s => s?.viaAio === true)
  if (!sources?.length) return
  const opts = options(card.id,url,ctx)
  ctx.waitUntil(warm(opts, async () => {
    const qualityCache = requests => enrich(requests,opts)
    await fetchStreams(sources.slice(0,4), {...env,qualityCache}, undefined, 9000)
  }).catch(()=>{}))
}
