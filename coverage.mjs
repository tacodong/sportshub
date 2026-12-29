import { nativeStreams, published } from './direct.mjs'
// Keep the shared Sports subscription private. Only mirror its Nuvio catalogs
// and native item IDs, never arbitrary AIOStreams paths or other providers.
const catalogId = /^(?:[\w-]+\.)?(nuvio_sports_[a-z0-9_]+)$/
const native = /^nuvio_sport_[^/?#\\\s\u0000-\u001f]{1,2048}$/u
const live = 'nuvio_sports_live'
let saved

export async function readSports(env, path, fetcher = fetch) {
  const base = new URL(env.SPORTS_MANIFEST_URL)
  if (base.protocol !== 'https:' || !base.pathname.endsWith('/manifest.json')) throw Error('Invalid Sports source')
  const url = new URL(path, base)
  if (url.origin !== base.origin || !url.pathname.startsWith(new URL('.', base).pathname)) throw Error('Invalid path')
  const response = await fetcher(url.href, {redirect:'manual', headers:{accept:'application/json'}, signal:AbortSignal.timeout(15000)})
  if (!response.ok) throw Error('Sports source unavailable')
  const data = await response.json()
  // AIOStreams reports a failed lookup as a stream row linking to its site.
  // Shown, it looks like a choice; saved, it hides streams that came back.
  if (Array.isArray(data.streams)) data.streams = data.streams.filter(s=>{
    if (!/^\s*\[❌\]/u.test(s?.name)) return true
    env.onNativeStreamError?.()
    return false
  })
  if (env.directManifest && Array.isArray(data.streams)) data.streams = nativeStreams(data.streams)
  return data
}

export async function catalogs(env, fetcher) {
  const now = Date.now()
  const previous = saved?.source === env.SPORTS_MANIFEST_URL ? saved : null
  if (previous?.until > now) return previous.rows
  try {
    const manifest = await readSports(env, 'manifest.json', fetcher)
    const rows = new Map()
    for (const row of manifest.catalogs) {
      const id = row.type === 'tv' && row.id.match(catalogId)?.[1]
      if (id) rows.set(id, row)
    }
    if (!rows.has(live) || !rows.has('nuvio_sports_networks') || !rows.has('nuvio_sports_replays')) throw Error('Incomplete Sports source')
    const visible = env.directManifest ? published(rows) : rows
    saved = {source:env.SPORTS_MANIFEST_URL, rows:visible, until:now+300000}
    return visible
  } catch (error) {
    if (previous) return previous.rows
    throw error
  }
}

export function extendManifest(data, rows) {
  const first = data.catalogs[0]
  first.extra = rows.get(live).extra
  data.catalogs = [first, ...Array.from(rows, ([id,row]) => ({...row,id})).filter(row => row.id !== live)]
  data.idPrefixes = ['sh_', 'nuvio_sport_']
  data.types = ['tv','series','channel']
  data.description = 'Ranked live sports, 24/7 networks, upcoming events and replays.'
  data.version = '1.0.2'
}

export function sportsRoute(path) {
  const item = path.match(/^\/(meta|stream)\/(tv|series|channel)\/(nuvio_sport_[^/]+)\.json$/)
  if (item) {
    let id
    try { id = decodeURIComponent(item[3]) } catch { return }
    if (!native.test(id) || id.includes('%')) return
    return {path:item[1]+'/'+item[2]+'/'+encodeURIComponent(id)+'.json'}
  }
  const cat = path.match(/^\/catalog\/tv\/(live_now|nuvio_sports_[a-z0-9_]+)(?:\/([^/]+))?\.json$/)
  if (!cat) return
  const extra = new URLSearchParams(cat[2] || '')
  for (const [key,value] of extra) {
    if (!['search','genre','skip'].includes(key) || value.length > 256 ||
        (key==='skip' && !/^\d{1,7}$/.test(value))) return
  }
  return {id:cat[1]==='live_now'?live:cat[1], extra}
}

export async function sportsPage(env, route, fetcher) {
  if (route.path) return readSports(env,route.path,fetcher)
  const rows = await catalogs(env,fetcher)
  let row = rows.get(route.id)
  // Saved Collections use working replay filters omitted from the public manifest.
  if (!row) {
    const match = route.id.match(/^(nuvio_sports_replays_[a-z_]+?)_(today|yesterday|this_week|older|premier_league|ucl|f1|mlb|nba|atp|nhl|nfl)$/)
    const parent = match && rows.get(match[1])
    if (parent) row = {id:parent.id+'_'+match[2]}
  }
  if (!row) return null
  const extra = route.extra.toString().replaceAll('+','%20')
  return readSports(env,'catalog/tv/'+row.id+(extra?'/'+extra:'')+'.json',fetcher)
}

const liveSnapshots = new Map()
export async function liveSupplement(env, route, ctx, load = sportsPage, budget = 1500) {
  const key = JSON.stringify([env.SPORTS_MANIFEST_URL,route.id,route.extra.toString()])
  const task = load(env,route).then(page=>{
    if (!Array.isArray(page?.metas)) return null
    liveSnapshots.delete(key)
    if (liveSnapshots.size >= 16) liveSnapshots.delete(liveSnapshots.keys().next().value)
    liveSnapshots.set(key,{page,until:Date.now()+300000})
    return page
  }).catch(()=>null)
  ctx.waitUntil(task)
  let timer
  const result = await Promise.race([task,new Promise(resolve=>{timer=setTimeout(resolve,budget)})])
  clearTimeout(timer)
  const saved = liveSnapshots.get(key)
  return result || (saved?.until > Date.now() ? saved.page : null)
}

export function completeLive(cards, items, parseId, makeCard) {
  const known = new Set()
  for (const card of cards) {
    for (const source of parseId(card.id)?.sources || []) {
      if (source.provider === 'NUVIO') known.add(source.id)
    }
  }
  const output = [...cards]
  for (const item of items) {
    if (!native.test(item?.id) || known.has(item.id) || item.id.includes('_ch_') ||
        (Array.isArray(item.genres) && item.genres.some(g=>/^networks$/i.test(g))) || typeof item.name !== 'string' ||
        /\bS(?:eason\s*)?\d{1,3}[\s,·•-]*E(?:p(?:isode)?\.?\s*)?\d{1,4}\b/i.test(item.name) ||
        !(/^(?:🔴\s*)?live\s*:/i.test(item.name) || /\blive\b/i.test(item.releaseInfo)) || item.externalUrl) continue
    known.add(item.id)
    output.push(makeCard(item))
  }
  return output
}

export function browserLinks(streams) {
  return Array.isArray(streams) ? streams.filter(s => {
    if (/support us|donate/i.test([s?.name,s?.title,s?.description].join(' '))) return false
    try { return new URL(s.externalUrl).protocol === 'https:' } catch { return false }
  }) : []
}
