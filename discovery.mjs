// The series variant exposes one episode. Normalize only that exact suffix.
export function pilotPath(path) {
  const normalized = path.replace(/^(\/stream\/series\/sh_[\w-]+)(?::1:1|%3[aA]1%3[aA]1)\.json$/, '$1.json')
  return /^\/(manifest\.json|catalog\/tv\/(?:live_now(?:\/.*)?|test_channels(?:\/skip=\d+)?)\.json|(?:meta|stream)\/(?:tv|series)\/sh_[\w-]+\.json|artwork\/.+\.png)$/.test(normalized)
    ? normalized : null
}

// Only hide a card after a conclusive lookup.
// A changed provider list gives the game a new ID and an immediate retry.
async function key(origin, scope, id) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify([scope,id])))
  return origin + '/.unavailable/' + Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2,'0')).join('')
}

export function conclusivelyUnavailable(status, ranked, fallbackFailed) {
  return !fallbackFailed && status && !status.upstream &&
    (ranked || ['empty_provider','empty_dead'].includes(status.reason)) || false
}

const recent = new Map()
const duration = 30000
const localKey = (origin,scope,id) => JSON.stringify([origin,scope,id])

export async function markUnavailable(path, {origin, scope, cache}) {
  const id = path.match(/^\/stream\/(?:tv|series)\/(sh_[\w-]+)\.json$/)?.[1]
  if (!cache || !id) return
  const marker = localKey(origin,scope,id)
  recent.delete(marker)
  if (recent.size >= 256) recent.delete(recent.keys().next().value)
  recent.set(marker,Date.now()+duration)
  await cache.put(await key(origin, scope, id), new Response('unavailable', {
    headers: {'cache-control':'public, max-age=30'}
  }))
}

export async function visibleCards(cards, {origin, scope, cache}) {
  if (!cache) return cards
  // Bound cache calls on busy slates and preserve upstream order and paging.
  const now = Date.now()
  const hidden = new Set(cards.filter(card=>(recent.get(localKey(origin,scope,card.id)) || 0)>now).map(card=>card.id))
  const queue = cards.filter(card=>!hidden.has(card.id)).slice(0,16)
  async function check() {
    while (queue.length) {
      const card = queue.shift()
      try {
        if (card.id && await cache.match(await key(origin, scope, card.id))) hidden.add(card.id)
      } catch { /* A cache miss or outage is inconclusive. */ }
    }
  }
  await Promise.all(Array.from({length:4}, check))
  return cards.filter(card => !hidden.has(card.id))
}
