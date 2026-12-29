// Preserve the installed catalog contract. Native manifests also advertise
// replay filters that belong inside existing Collections, not on Home.
const sports = 'football basketball motorsport hockey baseball mma golf tennis american_football college other upcoming replays_rugby cricket rugby darts'
const replays = 'football motorsport baseball basketball tennis hockey american_football'
const ids = ['live','networks','replays',...replays.split(' ').map(s=>'replays_'+s),...sports.split(' ')]
export function published(rows) {
  return new Map(ids.map(s=>'nuvio_sports_'+s).map(id=>{
    if (!rows.has(id)) throw Error('Missing native catalog')
    return [id,rows.get(id)]
  }))
}

export function directEnv(env, path = '') {
  // A shared Worker can opt one private installation in without changing
  // any request made with its original key.
  if (env.DIRECT_INSTALL_KEY) {
    if (!path.startsWith('/'+env.DIRECT_INSTALL_KEY+'/')) return env
    env = {...env, INSTALL_KEY:env.DIRECT_INSTALL_KEY}
  }
  if (!env.DIRECT_SPORTS_URL) return env
  const sources = {NUVIO:env.DIRECT_SPORTS_URL, NEBULA:env.DIRECT_NEBULA_URL}
  for (const value of Object.values(sources).filter(Boolean)) {
    const url = new URL(value)
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash ||
        !url.pathname.endsWith('/manifest.json')) throw Error('Invalid native source')
  }
  // Upstream uses this field to enable combined discovery and partition
  // caches. The value is the native URL and the discovery list is local.
  const catalogs = [{type:'tv',id:'nuvio_sports_live'},{type:'tv',id:'nuvio_sports_mma'}]
  if (sources.NEBULA) catalogs.push({type:'sports',id:'streamed-events-live-now'})
  return {...env, AIOSTREAMS_MANIFEST_URL:sources.NUVIO, SPORTS_MANIFEST_URL:sources.NUVIO,
    directManifest:{catalogs}, directSource(provider,id) {
      if (provider==='NUVIO' && /^nuvio_sport_[^/?#%\\]+$/.test(id)) return sources.NUVIO
      if (provider==='NEBULA' && /^streamed:[^/?#%\\]+$/.test(id)) return sources.NEBULA
    }, directCatalog(provider,id) {
      if (catalogs.some(c=>c.id===id && c.type===(provider==='NEBULA'?'sports':'tv')) &&
          Object.hasOwn(sources,provider)) return sources[provider]
    }}
}

// The shared Sports profile excludes explicitly low resolutions. Unknown
// quality is a valid fallback. Do not scan signed playback URLs for labels.
export function nativeStreams(rows) {
  return rows.filter(s=>{
    const label = [s?.name,s?.title,s?.description].join(' ')
    return s && !/\b(?:SD|144p|240p|360p|480p|540p|576p)\b/i.test(label) &&
      !/support us|donate|help keep servers/i.test(label)
  })
}
