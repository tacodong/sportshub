# SportsHub Worker profiles

This fork maintains the Worker extension on the `runtime` branch. Keep
`main` aligned with upstream. Branch upstream contributions from main and
port the relevant changes independently. Merge upstream updates into
runtime and run `npm ci && npm test` and a Wrangler dry run for each profile.

Use `pilot.mjs` as the Worker entry point for the guarded routes. Set
INSTALL_KEY and AIOSTREAMS_MANIFEST_URL as secrets. SPORTS_MANIFEST_URL
provides the full catalog when discovery is limited. PLAYLIST_HOST is an
exact trusted relay hostname. Never commit installation keys or manifest URLs.

SPORTHUB_PROFILE defaults to single. Setting it to multi selects a separate
manifest identity, discovers Nebula from combined catalogs and gives full
PenguPlay lookups 16 seconds. Both profiles support DIRECT_SPORTS_URL and
optional DIRECT_NEBULA_URL. Set DIRECT_INSTALL_KEY to restrict direct routing
to a separate install path and retain the existing backend for the original.
Keep SPORTHUB_EARLY_RETURN off to retain late alternatives even when quick
catalog checks are enabled.

The Worker augments live listings with unmatched native fixtures, preserves
replay and network routes, bounds the live supplement wait to 1.5 seconds
with a last-good snapshot, ranks distinct playback requests and enriches
quality in the background. Rendered artwork is shared only after the install
key is checked; the rendered cache does not store the key. Explicit season
and episode labels are excluded from the supplement, and conclusive empty
lookups briefly hide the matching live card. Deployment-specific names, secrets, time zone and
rollout policy belong to the operator. Test both keyed and unkeyed requests,
catalog continuity and real playback before rollout.

Compact TV labels favor channels and numbered feeds over technical details.
Full details remain in the description, including for native retries.

## Saved stream lists

Finding a game's streams takes about six seconds. `streams.mjs` keeps each
non-empty stream list in the edge cache for five minutes. For 30 seconds it is
served as it is, or for ten seconds if the lookup is incomplete. Late
conclusive playlist failures are removed from the saved generation;
inconclusive checks leave the stream as a backup. After the fresh window it is served at once while a new lookup replaces
it. Empty or failed lookups are never kept and never replace a good list. The
key is a hash of the whole request path, including the install key, so installs
share nothing. A replaced install key can still open its saved lists until they
expire.

Unlike the quality cache, this one holds playback links. Links sampled on
December 28, 2026 stayed the same between lookups, and any time stamps in them
were hours ahead. Clients whose link stopped working send `Cache-Control:
no-cache` for a separate new lookup. Concurrent normal requests for the
same path in one isolate share the serialized answer, not the I/O. Catalog
prewarming still checks only known sources for quality; it does not populate
the stream-list cache or add another full lookup. Remove this when upstream saves its own answers.
