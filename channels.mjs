// Public channel IDs in the NuvioSports networks catalog. Resolve playback
// at selection time through the same AIOStreams configuration as games.
export const channelRow = { type:'tv', id:'test_channels', name:'SportsHub · 24/7 Channels' }
const channels = [
  ['TSN 1', 'nuvio_sport_dlv_ch_111_tsn-1'],
  ['ESPN', 'nuvio_sport_cdn_ch_xx_espn'],
  ['Sky Sports News', 'nuvio_sport_dlv_ch_366_sky-sports-news'],
]

export async function channelResponse(path, base, env, metaOf, fetchStreams) {
  const catalog = path.match(/^\/catalog\/tv\/test_channels(?:\/skip=(\d+))?\.json$/)
  const item = path.match(/^\/(meta|stream)\/tv\/(sh_[\w-]+)\.json$/)
  if (!catalog && !item) return
  const cards = channels.map(([name, id]) => {
    const sourceIds = [{provider:'NUVIO',id,viaAio:true}]
    const event = {name,sourceIds,competition:'24/7 Test Channels',
      description:'Always-on sports channel. Reopen after 10–15 seconds to check cached quality. A ~ marks a sampled bitrate.'}
    const meta = {...metaOf(event,base,'png'),releaseInfo:'24/7 Channels',description:'Live sports network. Individual broadcasts can go offline.',genres:['Sports']}
    return {meta,sourceIds}
  })
  if (catalog) return {metas:cards.slice(Number(catalog[1] || 0)).map(c=>c.meta)}
  const card = cards.find(c=>c.meta.id===item[2])
  if (!card) return
  if (item[1]==='meta') return {meta:card.meta}
  return {streams:await fetchStreams(card.sourceIds,env),cacheMaxAge:2,staleRevalidate:0,staleError:0}
}
