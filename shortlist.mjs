export function playbackKey(s) {
  // A missing URL or player-exclusive notice must never consume a playable slot.
  if (!s.url || /Plays only in Nebula Player/i.test(s.description)) return s
  return JSON.stringify([s.url, s.behaviorHints?.proxyHeaders, s.behaviorHints?.headers,
    s.headers, s.proxyHeaders, s.drm, s.drmKey])
}

// SportsHub has already ranked within each language tier. Keep independent
// playback requests distinct even when two providers use the same URL.
export function shortlist(streams) {
  const seen = new Set()
  const unique = streams.filter(s => {
    if (/Plays only in Nebula Player/i.test(s.description) && s.description.endsWith('Addon: Nebula Sports')) return false
    if (!s.url) return true
    const key = playbackKey(s)
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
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

// TV and mobile join name + title (or the first description line) and take
// 70 UTF-16 units. Keep the multiline description intact for other clients.
function displayFields(stream) {
  const safeName = stream.name?.replace(/⚡ Verified/g, 'Playlist OK').replaceAll('⚡', '').trim()
  const fallback = {name: '🌐 ' + (safeName || 'Stream'), title: stream.title || ''}
  const lines = stream.description?.split(/\r?\n/).map(s => s.trim()).filter(Boolean)
  if (!stream.name || !lines?.length) return fallback
  const source = lines.at(-1).match(/^Addon: (Nuvio|PenguPlay|CNCVerse|StremVerse|Nebula Sports)$/)?.[1]
  if (!source) return fallback
  let provider = source
  let channel
  if (source === 'Nuvio') {
    if (!/^(?:🌐|(?:Web )?(?:⚡ )?Direct Stream|Web Stream)$/i.test(lines[0]) || !lines[1] || /^(Quality:|Addon:)|:\/\//i.test(lines[1])) return fallback
    const [name, ...parts] = lines[1].replace(/^[^\p{L}\p{N}]+/u, '').split(/\s*\|\s*/)
    if (!name) return fallback
    provider = name
    // NuvioSports repeats quality on the first TV line. The ranked fields below own it here.
    if (/^(?:\d{3,4}p|~?\d+(?:\.\d+)? (?:M|k)bps|(?:F?HD|SD|UHD) · ~?\d)/i.test(parts.at(-1) || '')) parts.pop()
    channel = parts.join(' ').replace(/📺|\s*\[[^\]]+\]$/gu, '')
      .replace(/\b(?:SD|HD|FHD|UHD)\b/gi, '').replace(/\s+/g, ' ').trim()
  } else {
    const text = lines.slice(0, -1).find(line => !/^(?:\d+p · Live$|.*:\/\/)/i.test(line))
    channel = text?.replace(/^[^\p{L}\p{N}]*Nebula Sports(?: \w+)? · |^Live\s*\|\s*| · PenguTV$/giu, '').trim()
  }
  const details = stream.name.split(' · ')
    .filter(x => !/^(Quality unknown|Bitrate unknown|Language unverified)$/i.test(x))
    .map(x => x.endsWith(' Mbps sample') ? '~' + x.slice(0,-7) :
      x.replace(/ Mbps reported$/, ' Mbps').replace(/^⚡ Verified$/, 'Playlist OK'))
  const quality = stream.description.match(/Quality:\s*(UHD|FHD|HD|SD)\b/i)?.[1]
  if (quality && !details.some(x => /\d+p\b/.test(x))) details.unshift(quality)
  const name = '🌐 ' + provider + (channel ? ' · ' + channel : '')
  const columns = details
  let title = columns.join(' · ') || 'Stream'
  // Fit the network before spending the remaining space on playlist status.
  if ((title.length > 48 && title.length + name.length > 62) ||
      (channel && columns.length > 1 && title.length + name.length > 67 && columns.includes('Playlist OK'))) {
    title = columns.join(' ').replace(/Playlist OK$/, 'HLS').replace('Up to ', '≤')
    if (title.length + name.length > 67) title = title.replace(/ HLS$/, '').replace(' English', ' EN')
  }
  return {name,title}
}

// Keep complete flag pairs, surrogate pairs and trailing combining marks.
function fit(text, room) {
  if (text.length <= room) return text
  let out = ''
  for (const token of text.match(/\p{Regional_Indicator}{2}|.\p{Mark}*/gu) || []) {
    if (out.length + token.length >= room) break
    out += token
  }
  return out.trimEnd() + '…'
}

export function formatStreams(streams) {
  const fields = streams.map(displayFields)
  const counts = new Map()
  const seen = new Map()
  const keys = fields.map(f => f && JSON.stringify([fit(f.name, 67 - f.title.length), f.title]))
  for (const key of keys) counts.set(key, (counts.get(key) || 0) + 1)
  return streams.map((stream, i) => {
    const key = keys[i]
    seen.set(key, (seen.get(key) || 0) + 1)
    const suffix = counts.get(key) > 1 ? ' #' + seen.get(key) : ''
    const title = fit(fields[i].title, 67 - suffix.length - Math.min(10,fields[i].name.length))
    const name = fit(fields[i].name, 67 - title.length - suffix.length)
    return {...stream, name: name + suffix, ...(title && {title})}
  })
}
