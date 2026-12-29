import { fetchStreams, externalMediaStream, playableRows, streamSourceKey } from './src/stream-selection.js'
import { browserLinks } from './coverage.mjs'
import { filterPlayback } from './playback.mjs'
import { shortlist, formatStreams } from './shortlist.mjs'

export async function fallbackStreams(rows, source, env, context = {}) {
  if (!Array.isArray(rows)) return []
  const preloaded = new Map([[streamSourceKey(source), {streams:playableRows(rows).playable}]])
  const ranked = await fetchStreams([source],env,undefined,undefined,preloaded,{waitUntil:context.waitUntil})
  const streams = await filterPlayback(shortlist(ranked),env,fetch,context)
  return streams.length ? formatStreams(streams) : formatStreams(browserLinks(rows.filter(s=>!externalMediaStream(s))))
}
