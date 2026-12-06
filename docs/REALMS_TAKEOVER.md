# REALMS development takeover

## Initial assessment

December 6, 2026. Assessed REALMS main at `7e9e9a4`, Network main at `dcdacf9`, Shyst at `3bfa320` and Killeя Amøng Us at `bf4c952`. All 33 existing REALMS tests passed before changes.

| Area | Verified starting state |
| --- | --- |
| Root alpha | `index.html` loads the v0.9 browser engine. It offers hotseat, AI, five 30-card rosters and Realm/faction effects. Gameplay, UI, choices and timers share mutable browser state. The root README and playtest checklist still mention retired Pressure mechanics. |
| Current platform | `platform/` has an Eliteborn-only catalogue, local Formation Lab and Deck Workshop draft. Six battlefield positions and Formation assembly are wired. Current printed effects, approved shared turn rules and Realm stages are incomplete. Profile, collection, economy and multiplayer were unavailable or incomplete. |
| Alternate branches | `rebuild/unified-tcg-foundation` records the authority conflict and confirmed copy limits. `rebuild/standalone-realms-game` supplies the detailed Eliteborn source and a separate arena with four generated rosters. `feature/crashout-link-handoff` targets the older link-token flow. |
| Deployment | The connected Cloudflare Pages project is `crashoutrealms`. It builds from the repository root, serves `platform` and uses `platform/experience-foundation` for production. Its verified release was `6dba353`. The project had no D1 binding or REALMS OAuth client bindings at inspection. Production lists an adapter-key binding. The Network deployment is separate. |
| Identity | Platform main uses direct Discord OAuth and in-page email/password against CrashØut Supabase. Live OIDC discovery publishes authorization, token, JWKS and userinfo endpoints. Shyst and Killeя Amøng Us establish game sessions using a confidential client, authorization code, S256 PKCE and verified ID token from the Network. The central registry and OIDC account-link claim are separate from a destination website session. |

## Development sequence

1. Add the Network website sign-in boundary, REALMS player provisioning, testable persistence and server-backed draft saves. Apply confirmed draft copy limits while preserving existing local draft data.
2. Reconcile the production format and faction sources against the latest approved rules. Map each card to a typed effect, explicit targets, trigger order and deterministic cases. Use one versioned rules engine as authority for bot and human gameplay.
3. Certify a full match, then all Realm and faction combinations. Implement server-owned matchmaking and match commands with seat authorization, optimistic sequence checks, command deduplication, private hand projections, reconnect and terminal results. Connect match history after terminal results can be written atomically.
4. Add collection grants, ownership-aware validation and trading against approved economy rules. Verify purchases and redemption through the existing Network economy before exposing the store.
5. Verify provider round-trip, server rules, multiplayer, reconnect, performance, accessible desktop/mobile controls and deployed migrations before release.

## Canon decisions and risks

- Preserve the root v0.9 runtime under the repository working contract. The production platform uses Crystal Isle / Prismites, The Lost Star / Moon Demons, Upper Strata / Eliteborn, The Endless / Continuum Displacers and Deadlands / Harvesters. Do not import old faction labels, attach production effects to art rosters, or publish the generated standalone rosters.
- Copy limits are four per standard Unit, one per Special and one per Legendary. A published format still needs the exact deck size, game timing and construction rules.
- Obtain the current four missing faction sources, shared rules and Realm progression decisions. Eliteborn component text while formed, new Realm stage thresholds/effects and the classification of any new card types need decisions. Some approved Eliteborn text requires the other Realm catalogues to resolve transformations.
- Identity uses the verified Network subject for a stable REALMS player ID. Release also needs an exact registered HTTPS callback and a disposable Network player for hosted round-trip QA. Publish the central mapping only through the existing trusted OIDC claim flow when the gateway and registry release are configured.

## Current implementation register

| System | State |
| --- | --- |
| Network website sign-in | Implemented in REALMS. Signed fixtures verify callback exchange, stable player provisioning, session rotation, expiry, renewal, logout and refused callbacks. Hosted provider sign-in awaits the deployment bindings and a disposable account. |
| Central mapping | Implemented as an explicit deployment option using the existing trusted gateway. Registry readiness and the hosted claim have a separate release gate. |
| Profile and deck drafts | Profile, D1 storage, local draft compatibility, optimistic save revisions and copy validation implemented. Published format rules and ownership checks remain pending. |
| Formation playtest | Local draft-to-match path and opt-in server-authoritative multiplayer implemented. Matchmaking, private state views, command replay, reconnect and terminal history work with the Formation Lab rules. The lab uses preset Eliteborn decks online and skips individual printed effects and Realm stages. |
| Production card effects | Formation aggregation and break exist. Individual printed triggers, choices and callbacks still need the approved production effect model. Cross-Realm Eliteborn effects such as Unwritten Result and Mutation also need the other four approved rosters. |
| Production multiplayer | Certify the shared phases, timing, faction effects, match format and deck registration. Then add timeouts and adjudication, progression, ranked queue and metrics using the tested server boundary. |
| Collection and store | Collection grants, ownership checks, packs, trading and economy redemption await approved product rules. The checked-in card browser is a catalogue, with ownership tracked separately once the collection service exists. |
| Deployment | Production bundle and two D1 migrations build and run in the Cloud preview runtime. The existing Pages production branch and Network settings were preserved. |

## Verification

- `npm run build` bundled the Pages worker and platform assets.
- `npm test` passed 31 tests, including the legacy v0.9 regression, Formation rules, draft validation, OAuth fixture exchange, player isolation and two-player D1 match actions. The test database applied both migrations.
- Headless Chromium verified the guest workshop and local play at 320, 390 and 1440 pixels. Separate authenticated browser contexts exercised synced draft reload, the two-player queue, turn exchange, reconnect, concession, and history using signed provider fixtures.
- The owner-only Cloud preview serves the build and returns the expected guest session state. Hosted OAuth, hosted D1 migration and production multiplayer verification remain open.

## Next owner decisions

- Provide the latest approved production rules and card sources for the four remaining factions, and confirm the published deck format, production turn timing, stage progression and Eliteborn component-text ruling.
- Confirm the intended REALMS HTTPS origin and where the confidential OAuth client is registered. Run a live provider round trip on an isolated deployment before enabling the central mapping or public discovery.
- Establish collection starter grants, acquisition provenance and trading rules before connecting the CrashØut economy.
