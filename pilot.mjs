import { directEnv } from './direct.mjs'
import { filterPlayback } from './playback.mjs'
import { pilotPath, conclusivelyUnavailable, markUnavailable, visibleCards } from './discovery.mjs'
import { catalogs, extendManifest, sportsRoute, sportsPage, completeLive, liveSupplement } from './coverage.mjs'
import { parseId, metaOf, eventFrom } from './src/index.js'
import addon from './src/worker.js'
import { qualityContext, prewarm } from './prewarm.mjs'
import { shortlist, formatStreams } from './shortlist.mjs'
import { cachedStreams } from './streams.mjs'
import { fallbackStreams } from './fallback.mjs'

export default {
  fetch: (request, env, ctx) => cachedStreams(request, ctx, health => pilot.fetch(request, env, ctx, health))
}

const pilot = {
  async fetch(request, env, ctx, health) {
    const url = new URL(request.url)
    env = directEnv(env,url.pathname)
    const prefix = '/' + env.INSTALL_KEY
    if (!env.INSTALL_KEY || !env.AIOSTREAMS_MANIFEST_URL || !url.pathname.startsWith(prefix + '/'))
      return new Response(null, {status:404})
    const raw = url.pathname.slice(prefix.length)
    const route = sportsRoute(raw)
    const headers = {'access-control-allow-origin':'*','cache-control':'private, no-store'}
    if (request.method !== 'GET') return new Response(null,{status:405})
    if (route && !raw.startsWith('/catalog/tv/live_now')) {
      // Preserve native replay episodes, media headers, browser links and network paging.
      try {
        const page = await sportsPage(env,route)
        // Replays are listed as series and name parts, not channels.
        if (Array.isArray(page?.streams) && !route.path?.startsWith('stream/series/')) page.streams = formatStreams(page.streams)
        return page ? Response.json(page,{headers}) : new Response(null,{status:404})
      } catch { return new Response(null,{status:502,headers}) }
    }
    const path = pilotPath(raw)
    if (raw.startsWith('/catalog/tv/live_now') && !route) return new Response(null,{status:404})
    if (!path) return new Response(null, {status:404})
    url.pathname = path
    url.search = ''
    const supplement = route && !Number(route.extra.get('skip'))
      ? liveSupplement(env,route,ctx) : null
    let streamStatus
    if (path.startsWith('/stream/')) env = {...env,onStreamResult:(count,upstream,reason)=>{
      streamStatus = {upstream,reason}
      if (upstream) health?.incomplete()
    }}
    env = qualityContext(url, env, ctx, health)
    const internal = new Request(url, {method:request.method})
    // Artwork contains no install URLs; use the shared rendered-PNG cache only after the key check above.
    if (path.startsWith('/artwork/')) return addon.fetch(internal,env,ctx)
    const response = await addon.fetch(internal,env,ctx,{publicBase:url.origin + prefix})
    const extra = await supplement
    if (!response.ok && !extra?.metas) return response
    const data = response.ok ? await response.json() : {metas:[]}
    if (data.catalogs) {
      try { extendManifest(data, await catalogs(env)) }
      catch { return new Response(null,{status:502,headers}) }
      if (env.SPORTHUB_PROFILE === 'multi') {
        data.id = 'community.sportshub.live.multi'
        data.name = 'SportsHub Multi'
      } else data.name = 'SportsHub Pilot'
      data.catalogs[0].name = 'SportsHub · Live Now · Ranked'
    }
    const context = {health, origin:url.origin, scope:prefix, cache:globalThis.caches?.default, waitUntil:ctx.waitUntil.bind(ctx)}
    if (data.metas && path.startsWith('/catalog/tv/live_now')) {
      if (Array.isArray(extra?.metas)) {
        data.metas = completeLive(data.metas, extra.metas, parseId, item => {
          let event
          try { event = eventFrom(item,'NUVIO',false) } catch { /* Keep unrecognized fixtures. */ }
          event ||= {name:item.name, sport:'other'}
          return metaOf({...event,sourceIds:[{provider:'NUVIO',id:item.id,viaAio:true}]},url.origin+prefix,'png')
        })
      }
      data.metas = await visibleCards(data.metas, context)
    }
    prewarm(data, url, env, ctx)
    if (data.streams) {
      const ranked = shortlist(data.streams)
      data.streams = formatStreams(await filterPlayback(ranked, env, fetch, context))
      let fallbackFailed = false
      if (!data.streams.length) {
        const id = path.match(/^\/stream\/(?:tv|series)\/(sh_[\w-]+)\.json$/)?.[1]
        const source = id && parseId(id)?.sources?.find(s => s.provider === 'NUVIO')
        const fallback = source && sportsRoute('/stream/tv/'+encodeURIComponent(source.id)+'.json')
        if (fallback) {
          const page = await sportsPage({...env,onNativeStreamError:()=>{fallbackFailed=true}},fallback).catch(()=>null)
          if (!Array.isArray(page?.streams)) fallbackFailed = true
          if (fallbackFailed) health?.incomplete()
          data.streams = await fallbackStreams(page?.streams, source, env, context)
        }
      }
      if (!data.streams.length && conclusivelyUnavailable(streamStatus,ranked.length,fallbackFailed)) {
        ctx.waitUntil(markUnavailable(path, context).catch(() => {}))
      }
    }
    return Response.json(data,{headers})
  }
}
