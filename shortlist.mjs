import { classifyLanguage } from './src/stream-language.js'

export function playbackKey(s) {
  // A missing URL or player-exclusive notice must never consume a playable slot.
  if (!s.url || /Plays only in Nebula Player/i.test(s.description)) return s
  return JSON.stringify([s.url, s.behaviorHints?.proxyHeaders, s.behaviorHints?.headers,
    s.headers, s.proxyHeaders, s.drm, s.drmKey])
}

// SportsHub has already ranked within each language tier. Keep independent
// playback requests distinct even when two providers use the same URL.
export function shortlist(streams) {
  const positions = new Map(), unique = []
  for (const s of streams) {
    if (/Plays only in Nebula Player/i.test(s.description) && s.description.endsWith('Addon: Nebula Sports')) continue
    const key = playbackKey(s)
    if (positions.has(key)) {
      const i = positions.get(key)
      unique[i] = mergeDisplay(unique[i],s)
    } else {
      positions.set(key,unique.length)
      unique.push(s)
    }
  }
  // Compare English and unclassified home feeds on picture quality.
  // Keep other languages as alternatives, then prefer evidence of a live playlist.
  const score = s => {
    const label = s.name || ''
    const english = /\bEnglish\b/i.test(label)
    return [english || (/Language unverified/i.test(label) && / fps| Mbps|\d{3,4}p/.test(label)) ? 2 : /Language unverified/i.test(label) ? 1 : 0,
      Number(label.match(/\b(\d{3,4})p\b/i)?.[1] || 0),
      Number(label.match(/(\d+(?:\.\d+)?) fps/i)?.[1] || 0),
      Number(/⚡ Verified/.test(label)), Number(label.match(/(\d+(?:\.\d+)?) Mbps/i)?.[1] || 0),
      Number(english)]
  }
  return unique.map(stream => ({stream, rank:score(stream)})).sort((a,b) => {
    for (let i=0; i<a.rank.length; i++) if (a.rank[i] !== b.rank[i]) return b.rank[i]-a.rank[i]
    return 0
  }).map(item=>item.stream)
}

const web = /^(?:🌐|(?:Web )?(?:⚡ )?Direct Stream|Web Stream)$/i
const qualityLine = /^(?:📺\s*)?(?:Quality:|Addon:)|:\/\//i
const placeholder = /^(?:quality|low quality|auto|extract|direct stream|web stream|(?:F?HD|SD|UHD|\d{3,4}p))(?:\s*\d+)?$/i
const feedLabel = /^(?:(server|feed)\s*#?\s*(\d+)|(home|away))$/i

function channelFields(text) {
  let region, feed
  const channel = text.split(/\s*\|\s*/).map(part => {
    const tag = part.match(/\s*\[([A-Z]{2})(?:\s*[•·][^\]]+)?\]$/)
    if (tag) part = part.slice(0,tag.index)
    const flag = part.match(/\p{Regional_Indicator}{2}/u)?.[0]
    region ||= [tag?.[1],flag].filter(Boolean).join(' ')
    part = part.replace(/📺|\p{Regional_Indicator}{2}|\[\d+\s*fps\]|\b(?:SD|HD|FHD|UHD)\b/giu,'').replace(/\s+/g,' ').trim()
    if (tag && part.endsWith(' '+tag[1])) part = part.slice(0,-3)
    const match = part.match(feedLabel)
    if (match) {
      feed ||= match[2] ? `${match[1][0].toUpperCase()}${match[1].slice(1).toLowerCase()} ${match[2]}` : match[3]
      return ''
    }
    return placeholder.test(part) || /^(?:\d{3,4}p|~?\d+(?:\.\d+)? (?:M|k)bps)/i.test(part) ? '' : part
  }).filter(Boolean).join(' ')
  return {channel,region,feed}
}

export function mergeDisplay(first, next) {
  const a = displayFields(first), b = displayFields(next)
  const fields = ['channel','region','feed']
  const same = (x,y) => x.toLowerCase() === y.toLowerCase()
  if (!a.description || !/\nAddon: [^\n]+$/.test(a.description) || !a.service || !b.service || !same(a.service,b.service) ||
      fields.some(field=>a[field] && b[field] && !same(a[field],b[field]))) return first
  const missing = fields.filter(field=>!a[field] && b[field])
  if (!missing.length) return first
  const lines = a.description.split('\n')
  lines.splice(-1,0,...missing.map(field=>`Display ${field}: ${b[field]}`))
  return {...first,description:lines.join('\n')}
}

function displayFields(stream) {
  const lines = stream.description?.split(/\r?\n/).map(s=>s.trim()).filter(Boolean) || []
  const source = lines.at(-1)?.match(/^Addon: (Nuvio|PenguPlay|CNCVerse|StremVerse|Nebula Sports)$/)?.[1]
  const native = !source && web.test(stream.name || '') && stream.title
  let service = source, fields = {}
  let description = stream.description
  if (source === 'Nuvio' || native) {
    const line = native ? stream.title.split(/\r?\n/)[0] : web.test(lines[0]) && lines[1]
    if (line && !qualityLine.test(line)) {
      const [name, ...parts] = line.replace(/^[^\p{L}\p{N}]+/u,'').split(/\s*\|\s*/)
      service = name || source
      fields = channelFields(parts.join(' | '))
    }
    if (native) description = [...new Set([stream.name,stream.title,description].filter(Boolean))].join('\n')
  } else if (source) {
    for (const line of lines.slice(0,-1)) {
      if (qualityLine.test(line) || line.startsWith("Display ") || /^\d+p · Live$|^~?\d[\d.]*\s*(?:fps|Mbps)\b|^⚡ Verified/i.test(line)) continue
      // Nebula names the feed after its own name. Its other lines are quality and greetings.
      if (source === 'Nebula Sports' && !/Nebula Sports(?: \w+)? · /i.test(line)) continue
      const text = line.replace(/^[^\p{L}\p{N}]*Nebula Sports(?: \w+)? · |^Live\s*\|\s*| · PenguTV$|^PlayFyProvider\s*·\s*/giu,'').trim()
      const next = channelFields(text)
      if (next.channel) { fields = {...fields,...next,feed:next.feed || fields.feed}; break }
      if (next.feed) fields = next
    }
  }
  for (const line of lines) {
    const extra = line.match(/^Display (channel|region|feed): (.+)$/)
    if (extra) fields[extra[1]] ||= extra[2]
  }
  const details = (stream.name || '').split(' · ')
    .filter(x=>x && !/^(Quality unknown|Bitrate unknown|Language unverified)$/i.test(x))
    .map(x=>x.endsWith(' Mbps sample') ? '~'+x.slice(0,-7) : x.replace(/ Mbps reported$/,' Mbps').replace(/^⚡ Verified$/,'Playlist OK'))
  if (!service) return {name:'🌐 '+(details.join(' · ').replaceAll('⚡','').trim() || 'Stream'),title:stream.title || '',description}
  const quality = details.find(x=>/^(?:Up to )?\d{3,4}p$|^(?:UHD|FHD|HD|SD)$/i.test(x)) ||
    description?.match(/Quality:\s*((?:UHD|FHD|HD|SD)\b|\d{3,4}p\b)|^(UHD|FHD|HD|SD)$/im)?.slice(1).find(Boolean)
  const languageLabel = classifyLanguage(native ? {...stream,description} : {name:stream.name}).languageLabel
  const language = languageLabel === 'Language unverified' ? '' : languageLabel
  const technical = details.filter(x=>/fps|Mbps|Playlist OK/i.test(x))
  return {...fields,service,quality,language,technical,description}
}

// Keep complete flag pairs, surrogate pairs and trailing combining marks.
function fit(text, room) {
  if (room < 1) return ''
  if (text.length <= room) return text
  let out = ''
  for (const token of text.match(/\p{Regional_Indicator}{2}|.\p{Mark}*/gu) || []) {
    if (out.length + token.length >= room) break
    out += token
  }
  return out.trimEnd() + '…'
}

const join = values => values.filter(Boolean).join(' · ')
function compact(f, room) {
  if (!f.service) {
    const title = fit(f.title,room-Math.min(10,f.name.length)-3)
    return {name:fit(f.name,room-(title ? title.length+3 : 0)),title}
  }
  const service = '🌐 '+f.service
  const channel = f.channel || 'Channel not listed'
  const feed = f.feed
  if (!f.channel && feed && join([service,channel,feed]).length > room) {
    return {name:fit(service,room-feed.length-3),title:feed}
  }
  const name = join([service,channel])
  const region = !f.channel && feed && join([name,f.region,feed]).length > room ? '' : f.region
  const fields = [region,feed,f.language,f.quality,...f.technical].filter(Boolean)
  while (fields.length && join([name,...fields]).length > room) fields.pop()
  return fields.length ? {name:fit(name,room),title:join(fields)} : {name:fit(name,room-9),title:'Stream'}
}

export function formatStreams(streams) {
  const fields = streams.map(displayFields)
  const counts = new Map(), seen = new Map()
  const keys = fields.map(f=>JSON.stringify(compact(f,70)))
  for (const key of keys) counts.set(key,(counts.get(key) || 0)+1)
  return streams.map((stream,i) => {
    const key = keys[i]
    seen.set(key,(seen.get(key) || 0)+1)
    const suffix = counts.get(key)>1 ? ' #'+seen.get(key) : ''
    const {name,title} = compact(fields[i],70-suffix.length)
    return {...stream,name:name+suffix,...((title || stream.title) && {title}),
      ...(fields[i].description && {description:fields[i].description})}
  })
}
