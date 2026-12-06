# CrashØut Network integration

REALMS follows the Network website flow used by Killeя Amøng Us and Shyst. Their identifiers and registered callbacks belong to their own games.

1. **Log in** opens `/api/auth/network/start` on REALMS.
2. The server creates a ten-minute browser-bound flow, then redirects to the CrashØut issuer with an authorization code challenge using S256 PKCE, state and nonce.
3. CrashØut handles account registration, provider sign-in and consent. It returns to `/api/auth/network/callback` on the exact registered HTTPS origin.
4. REALMS consumes the flow atomically, exchanges the code at CrashØut and checks the returned ID token's signature, issuer, audience, authorized party, lifetime, subject and nonce. The verified subject provisions or resolves the same REALMS player ID on each sign-in.
5. The browser receives an opaque, secure, HTTP-only session cookie. REALMS stores its hash and renews its server session with CrashØut when the provider token expires. Sign-out revokes the REALMS session. CrashØut manages its own Network session.

The published issuer is `https://qcmfnkuyinhfdxnuvneb.supabase.co/auth/v1`. [OIDC discovery](https://qcmfnkuyinhfdxnuvneb.supabase.co/auth/v1/.well-known/openid-configuration)

## Environment setup

| Binding | Value |
| --- | --- |
| `REALMS_DB` | The D1 database for this deployment, with both migrations applied |
| `CRASHOUT_OIDC_CLIENT_ID` | A confidential OAuth client registered specifically for REALMS in this environment |
| `CRASHOUT_OIDC_CLIENT_SECRET` | That client's Cloudflare secret, using `client_secret_basic` |
| `CRASHOUT_OIDC_REDIRECT_URI` | Exact HTTPS callback registered with CrashØut, ending in `/api/auth/network/callback` |
| `REALMS_FORMATION_PLAYTEST` | Optional `true` for an authenticated two-player Formation playtest |
| `CRASHOUT_CLAIM_IDENTITY` | Optional `true` once the central destination claim is approved and ready |
| `CRASHOUT_REALMS_ADAPTER_KEY` | Dedicated server secret for the central mapping claim |

For the currently configured Pages hostname, the candidate callback is `https://crashoutrealms.pages.dev/api/auth/network/callback`. Verify the intended origin and its registration before setting the binding. Use separate clients and callbacks for staging and production.

The central catalogue and the trusted `game_links` mapping have their own release gate. The website can authenticate and maintain game sessions independently, as the existing Network game website flow does. Enabling the optional claim makes each sign-in call the existing `claim-destination-identity` gateway with the verified ID token, nonce and stable REALMS player ID. That mode requires the `CRASHOUT_OIDC_CLIENT_ID_REALMS` and `CRASHOUT_REALMS_ADAPTER_KEY_SHA256` bindings on the existing central gateway plus a ready REALMS registry entry. Verify that any existing mapping refers to the intended stable player before enabling claims. The REALMS server never receives the central service-role key.

For hosted verification, complete registration or returning sign-in with a disposable CrashØut player, verify the stable REALMS player ID on a second login, sync and reopen a draft on another device, and check local logout and provider renewal. Verify an authenticated two-player browser match on the isolated playtest environment before rollout.
