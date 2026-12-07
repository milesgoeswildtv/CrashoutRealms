# REALMS platform

The platform has six destinations, a local Formation Lab, a Realm-aware Deck Workshop, CrashØut Network sign-in and a REALMS profile. An optional online Formation playtest uses the same tested Formation engine and a D1-backed match service.

The root PWA remains the v0.9 playtest. Its card data and Realm rules are historical references for the platform. See the [development takeover](../docs/REALMS_TAKEOVER.md) for the current architecture, rollout plan and canon decisions.

## Run and verify

Use Node 22 or newer.

```sh
npm ci
npm run build
npm test
npm run preview
```

Use `npm run test:browser` while the preview is running. Set `CHROMIUM_PATH` to a compatible Chromium executable if it is installed outside `/usr/bin/chromium`. The browser check uses signed Network fixtures and an isolated D1 database for authenticated paths. The preview's guest mode supports local drafts and the local Formation Lab.

## Decks and play

Choose a Realm to create a deck draft. The checked-in library contains 30 Eliteborn cards. Four other Realm catalogues still need approved card sources. The workshop applies four copies per standard Unit and one per Special or Legendary. Match certification needs a published format.

Signed-in players can sync several drafts, reopen them on a second device, and load the latest version if a concurrent edit wins. A guest draft stays in browser storage until the player explicitly syncs it. The local Formation Lab can load a valid Eliteborn draft or use a preset deck.

The online Formation playtest is opt-in for a configured environment. Players queue with preset Eliteborn decks, reconnect to the active match, and can see completed results in Profile. The server owns card order, hand visibility, turn processing and terminal results. The playtest uses the local Formation rules and current printed catalogue. Card-specific effects, Realm progression, collection ownership, ranked play, and the production match format need further work.

## Deployment

The existing Cloudflare Pages project builds from the repository root. Its current settings serve `platform/`. The repository's `functions/api/[[path]].js` entry point supports that layout. The production build also emits an advanced-mode Pages bundle in `dist/`. A deployment using that bundle sets the Pages build command to `npm run build` and the output directory to `dist`.

Configure a separate D1 database per environment. Apply [the platform migration](../migrations/0001_platform.sql) and [Formation playtest migration](../migrations/0002_formation_playtest.sql) in order and bind the database as `REALMS_DB`. Use the database attached to the deployment environment when verifying migrations and data.

See the [CrashØut Network setup](services/README.md) for the exact OAuth callback and server bindings. Enable live settings only after browser verification on the target origin.
