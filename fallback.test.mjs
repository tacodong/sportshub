import test from 'node:test'
import assert from 'node:assert/strict'
import { fallbackStreams } from './fallback.mjs'

test('a second native answer returns eligible playback ahead of browser links', async () => {
  const browser = {externalUrl:'https://browser.test/watch'}
  const playback = {url:'https://video.test/game.mp4',name:'1080p English',drm:'example',behaviorHints:{notWebReady:true}}
  const rows = [browser, playback, {externalUrl:'https://video.test/low.mp4',name:'480p English'}]
  const [row] = await fallbackStreams(rows,{provider:'NUVIO',id:'known'}, {SPORTHUB_MIN_STREAM_RESOLUTION:'720'})
  assert.equal(row.url,playback.url)
  assert.equal(row.drm,playback.drm)
  assert.deepEqual(row.behaviorHints,playback.behaviorHints)
  assert.deepEqual(await fallbackStreams([browser,rows.at(-1)],{provider:'NUVIO',id:'known'},{SPORTHUB_MIN_STREAM_RESOLUTION:'720'}),[{...browser,name:'🌐 Stream'}])
})
