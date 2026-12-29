import test from 'node:test';
import assert from 'node:assert/strict';
import worker, { makeId } from '../src/index.js';

test('a slow usable known source does not wait for rediscovery', async t => {
  let finishSource, finishDiscovery, rediscoveryStarted;
  const rediscovery = new Promise(resolve => { rediscoveryStarted = resolve; });
  const source = new Promise(resolve => { finishSource = resolve; });
  const catalog = new Promise(resolve => { finishDiscovery = resolve; });
  const pending = [];
  const env = { SPORTHUB_CATALOG_FIRST: 'true', AIOSTREAMS_MANIFEST_URL: 'https://aio.test/manifest.json',
    FETCH_AIOSTREAMS: async input => {
      if (new URL(input).pathname.includes('/stream/')) return source;
      rediscoveryStarted();
      return catalog;
    } };
  const id = makeId({ sport: 'basketball', name: 'A vs B', sourceIds: [{ provider: 'NUVIO', id: 'known', viaAio: true }] });
  const result = worker.fetch(new Request(`https://home.test/stream/tv/${id}.json`), env,
    { waitUntil: promise => pending.push(promise) });
  const timeout = AbortSignal.timeout(4000);
  const deadline = new Promise((_, reject) => timeout.addEventListener('abort', () => reject(new Error('blocked by discovery')), {once:true}));
  try {
    await Promise.race([rediscovery, deadline]);
    finishSource(Response.json({ streams: [{ name: 'English', url: 'https://video.test/known.mp4' }] }));
    const { streams } = await (await Promise.race([result, deadline])).json();
    assert.deepEqual(streams.map(s => s.url), ['https://video.test/known.mp4']);
  } finally {
    finishDiscovery(Response.json({ catalogs: [] }));
    await result;
    await Promise.all(pending);
  }
});

test('the fork keeps slower known alternatives when early return is off', async () => {
  let release;
  const slower = new Promise(resolve => { release = resolve; });
  const env = { SPORTHUB_CATALOG_FIRST: 'true', SPORTHUB_EARLY_RETURN: 'false',
    AIOSTREAMS_MANIFEST_URL: 'https://aio.test/manifest.json',
    FETCH_AIOSTREAMS: async input => {
      const path = new URL(input).pathname;
      assert.ok(path.includes('/stream/'));
      if (path.endsWith('/slow.json')) await slower;
      return Response.json({ streams: [{ name: 'English', url: 'https://video.test' + path + '.mp4' }] });
    } };
  const id = makeId({ sport: 'basketball', sourceIds: ['fast', 'slow'].map(id => ({ provider: 'NUVIO', id, viaAio: true })) });
  const result = worker.fetch(new Request(`https://home.test/stream/tv/${id}.json`), env, {waitUntil() {}});
  release();
  const { streams } = await (await result).json();
  assert.equal(streams.length, 2);
  assert.ok(streams.some(stream => stream.url.includes('/slow.json')));
});
