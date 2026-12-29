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
replay and network routes, ranks distinct playback requests and enriches
quality in the background. Deployment-specific names, secrets, time zone and
rollout policy belong to the operator. Test both keyed and unkeyed requests,
catalog continuity and real playback before rollout.
