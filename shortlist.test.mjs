import test from 'node:test'
import assert from 'node:assert/strict'
import { shortlist, formatStreams } from './shortlist.mjs'

test('keeps the top ranked duplicate, home backup and alternate feed', () => {
  const home = {url:'a', name:'1080p · English'}
  const away = {url:'b', name:'720p · English'}
  const backup = {url:'c', name:'1080p · Language unverified'}
  const other = {url:'d', name:'1080p · Portuguese'}
  assert.deepEqual(shortlist([home, {...home,name:'720p · English'}, away, other, backup]), [home,backup,away,other])
  assert.deepEqual(shortlist([other]), [other])
})
test('preserves signed variants and different playback headers', () => {
  const a = {url:'https://example.org/a?feed=1'}
  const items = [a,{...a, behaviorHints:{proxyHeaders:{request:{Origin:'https://example.org'}}}}, {url:a.url+'2'}]
  assert.deepEqual(shortlist(items),items)
  assert.deepEqual(shortlist([]),[])
})

test('does not truncate distinct fallbacks even when quality is unknown', () => {
  const feeds = Array.from({length: 20}, (_, i) => ({url: String(i), name: 'Quality unknown'}))
  assert.deepEqual(shortlist([...feeds, ...feeds]), feeds)
})

const label = s => [s.name, s.title || s.description.split('\n')[0]].join(' · ')
function feed(line, quality = 'FHD', name = '1080p · Bitrate unknown · English') {
  return { name, description: `⚡ Direct Stream\n🏈 ${line}\n📺 Quality: ${quality}\nAddon: Nuvio`,
    url: 'https://example.org/live', behaviorHints: {proxyHeaders: {request: {Origin: 'https://example.org'}}} }
}
test('Nuvio sees channel, provider and known details before its 70 character cutoff', () => {
  const s = feed('CDNLiveTV | 📺 Channel 5 FHD UK 🇬🇧 [UK • English]')
  const [result] = formatStreams([s])
  assert.equal(label(result), '🌐 CDNLiveTV · Channel 5 UK 🇬🇧 · 1080p · English')
  const {title, ...rest} = result
  assert.deepEqual({...rest, name:s.name}, s)
})
test('retains bitrate, feed side and verification without inventing audio', () => {
  const s = feed('PPV.st | 📺 HD | Home', '1080p · 11.7 Mbps', '1080p · 11.7 Mbps reported · Language unverified · ⚡ Verified')
  assert.equal(label(formatStreams([s])[0]), '🌐 PPV.st · Home · 1080p · 11.7 Mbps · Playlist OK')
})
test('numbers indistinguishable backups and preserves HD when resolution is missing', () => {
  const s = feed('SportsBite', 'HD', 'Quality unknown · Bitrate unknown · Language unverified')
  assert.deepEqual(formatStreams([s, {...s,url:'https://example.org/b'}]).map(label), ['🌐 SportsBite #1 · HD','🌐 SportsBite #2 · HD'])
})
test('long channel names fit, unknown formats retain their source', () => {
  const s = feed('CDNLiveTV | 📺 ' + 'Long channel '.repeat(8))
  const other = { name:'Original', description:'Alternate provider' }
  const [result, untouched] = formatStreams([s,other])
  assert.ok(label(result).length <= 70)
  assert.match(label(result), /^🌐 CDNLiveTV .* · 1080p · English$/)
  assert.deepEqual(untouched,{...other,name:'🌐 Original'})
})

test('multi-provider rows identify the source and keep quality within the client label', () => {
  for (const [provider, info] of [
    ['PenguPlay', '720P · Live\nUSA NHL 03 · PenguTV'],
    ['CNCVerse', 'PlayFyProvider · Auto'],
    ['Nebula Sports', '🎆 Nebula Sports HD · ESPN+'],
    ['StremVerse', 'Arena 1'],
  ]) {
    const entry = {name:'720p · Bitrate unknown · English', description:info + '\nAddon: ' + provider}
    const [row] = formatStreams([entry])
    assert.ok(label(row).includes(provider))
    if (provider === 'Nebula Sports') assert.equal(row.name,'🌐 Nebula Sports · ESPN+')
    assert.ok(label(row).includes('720p · English'))
    assert.ok(!label(row).includes('unknown') && label(row).length <= 70)
    assert.equal(row.description, entry.description)
  }
})
test('skip player-exclusive feeds and keep other Nebula links', () => {
  const exclusive = {url:'1', description:'Plays only in Nebula Player\nAddon: Nebula Sports'}
  const regular = {url:'2', description:'ESPN+\nAddon: Nebula Sports'}
  assert.deepEqual(shortlist([exclusive,regular]), [regular])
})

test('verified rates, fps and sampled rates fit without clipping a flag', () => {
  const s = feed('DaddyLive | 📺 TSN3 🇨🇦 [CA • English]', 'HD', '1080p · 59.94 fps · 4.24 Mbps avg · English · ⚡ Verified')
  const t = label(formatStreams([s])[0])
  assert.ok(t.length <= 70)
  assert.match(t, /TSN3 🇨🇦/)
  assert.match(t, /59.94 fps/)
  assert.match(t, /4.24 Mbps avg/)
  assert.doesNotMatch(t, /· ·/)
  const sampled = feed('SportsBite', 'HD', 'HD · 1.66 Mbps sample · Language unverified')
  assert.match(label(formatStreams([sampled])[0]), /~1.66 Mbps/)
})

test('direct, hosted and unknown web rows use the globe even when verified', () => {
  const entry = feed('SportsBite', 'HD', '720p · English · ⚡ Verified')
  const streams = [
    {...entry, url:'https://relay.example/api/manifest.m3u8?x=1'},
    {...entry, url:'https://relay.example/live'},
    {...entry, description: entry.description.replace('⚡ Direct', 'Web')},
    {...entry, description:'Alternate source'},
    {...entry, externalUrl:'https://example.org/watch'},
  ]
  for (const row of formatStreams(streams)) {
    assert.match(label(row), /^🌐 /)
    assert.doesNotMatch(label(row), /⚡/)
    assert.match(label(row), /Playlist OK/)
  }
  const globe = {...entry, description:'🌐\nSportsBite | Home\nAddon: Nuvio'}
  assert.match(label(formatStreams([globe])[0]), /^🌐 SportsBite · Home/)
  const updated = {...entry, description:'Web ' + entry.description}
  assert.match(label(formatStreams([updated])[0]), /^🌐 SportsBite/)
})

test('matching channel names retain different URLs, hint headers and DRM', () => {
  const a = {url:'https://example.org/a',name:'ESPN'}
  const options = [a, {...a,url:a.url+'2'}, {...a,behaviorHints:{headers:{Origin:'other'}}},
    {...a,drmKey:'different'}]
  assert.deepEqual(shortlist([...options,{...a,name:'Another source'}]),options)
})

test('measured motion and detail lead, with language and fallback ordering preserved', () => {
  const rows = ['576p · English · ⚡ Verified','1080p · 50 fps · 9 Mbps sample · Language unverified',
    '1080p · 60 fps · 7 Mbps sample · English','1080p · 60 fps · 8 Mbps sample · English','2160p · German']
    .map((name,i)=>({url:String(i),name}))
  assert.deepEqual(shortlist(rows).map(s=>s.url),['3','2','1','0','4'])
})

test('NuvioSports first-line quality appears once and keeps channel text', () => {
  const s = feed('RoxieStreams | Home | 1080p 50 fps · ~8.2 Mbps', '1080p 50 fps · ~8.2 Mbps', '1080p · 50 fps · 8.2 Mbps sample · Language unverified')
  assert.equal(label(formatStreams([s])[0]),'🌐 RoxieStreams · Home · 1080p · 50 fps · ~8.2 Mbps')
})

test('the broadcaster survives playlist status and measured detail on narrow clients', () => {
  for (const channel of ['NBA League Pass', 'NFL Game Pass on DAZN']) {
    const row = feed('SportsBite | 📺 ' + channel, 'HD', '1080p · 29.97 fps · 5.56 Mbps peak · Language unverified · ⚡ Verified')
    const text = label(formatStreams([row])[0])
    assert.ok(text.includes(channel), text)
    assert.ok(text.length <= 70)
    assert.match(text, /1080p.*29.97 fps.*5.56 Mbps peak/)
  }
})
