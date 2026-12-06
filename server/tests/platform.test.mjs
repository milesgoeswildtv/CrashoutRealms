import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { createHash, randomUUID } from "node:crypto";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { Miniflare } from "miniflare";
import { migrateDatabase } from "../../scripts/database.mjs";
import { handleRequest } from "../api.mjs";
import { CALLBACK, ISSUER } from "../network-auth.mjs";
import { verifyNetworkToken } from "../network-token.mjs";

const origin = "https://realms.example";
const subject = "54c770fc-be13-487b-ad7c-aeb7769afb92";
const otherSubject = "1d5f1c30-8575-4c9e-916f-d594a56555ce";
const clientId = "realms-oauth-fixture";
const clientSecret = "server-fixture-only";
let mf, db, signing, env;
let clock = Date.UTC(2026, 11, 6);
const now = () => clock;

before(async () => {
  signing = await generateKeyPair("ES256");
  mf = new Miniflare({
    modules: true, script: "export default { fetch() { return new Response(null); } }",
    compatibilityDate: "2026-08-06", d1Databases: ["REALMS_DB"]
  });
  db = await mf.getD1Database("REALMS_DB");
  await migrateDatabase(db);
  env = {
    REALMS_DB: db,
    CRASHOUT_OIDC_CLIENT_ID: clientId,
    CRASHOUT_OIDC_CLIENT_SECRET: clientSecret,
    CRASHOUT_OIDC_REDIRECT_URI: origin + CALLBACK
  };
});

after(async () => { await mf?.dispose(); });

function hit(path, options = {}, fetcher, bindings = env) {
  return handleRequest(new Request(origin + path, options), bindings, { verificationKey: signing.publicKey, now, fetcher });
}

function pair(response, name) {
  const value = response.headers.getSetCookie().find(header => header.startsWith(name + "="));
  return value?.split(";")[0];
}

async function openFlow(route = "profile", sessionCookie) {
  const start = await hit("/api/auth/network/start?return=" + encodeURIComponent(route), {
    headers: sessionCookie ? { Cookie: sessionCookie } : {}
  });
  assert.equal(start.status, 302);
  const authorize = new URL(start.headers.get("Location"));
  const flow = pair(start, "__Host-realms-flow");
  const { searchParams: query } = authorize;
  assert.equal(authorize.origin + authorize.pathname, ISSUER + "/oauth/authorize");
  assert.equal(query.get("client_id"), clientId);
  assert.equal(query.get("redirect_uri"), origin + CALLBACK);
  assert.equal(query.get("code_challenge_method"), "S256");
  assert.equal(query.get("scope"), "openid profile");
  assert.match(start.headers.get("Set-Cookie"), /Secure; HttpOnly; SameSite=Lax/);
  return { flow, query, sessionCookie };
}

function callback(flow, query = {}, fetcher, bindings = env) {
  const params = new URLSearchParams({ code: "returned-code", state: flow.query.get("state"), ...query });
  const cookie = [flow.flow, flow.sessionCookie].filter(Boolean).join("; ");
  return hit(CALLBACK + "?" + params, { headers: { Cookie: cookie } }, fetcher, bindings);
}

async function idToken(overrides = {}, key = signing.privateKey) {
  return new SignJWT({
    iss: ISSUER, sub: subject, aud: clientId, iat: now() / 1000, exp: now() / 1000 + 120,
    preferred_username: "REALMS player", ...overrides
  }).setProtectedHeader({ alg: "ES256", kid: "fixture" }).sign(key);
}

function network(flow, claims = {}, options = {}) {
  return async (endpoint, request) => {
    if (endpoint.endsWith("/claim-destination-identity")) {
      if (!options.claim) throw new Error("Unexpected mapping request.");
      return options.claim(request);
    }
    assert.equal(endpoint, ISSUER + "/oauth/token");
    assert.equal(request.redirect, "error");
    assert.equal(request.headers.Authorization, "Basic " + btoa(clientId + ":" + clientSecret));
    assert.equal(request.body.get("grant_type"), "authorization_code");
    assert.equal(request.body.get("redirect_uri"), origin + CALLBACK);
    const challenge = createHash("sha256").update(request.body.get("code_verifier")).digest("base64url");
    assert.equal(challenge, flow.query.get("code_challenge"));
    const token = await idToken({ nonce: flow.query.get("nonce"), ...claims }, options.key);
    return Response.json({
      id_token: token, access_token: "provider-access", refresh_token: "provider-refresh",
      expires_in: options.expires ?? 120
    });
  };
}

async function sessionFor(networkSubject = subject) {
  const flow = await openFlow();
  const response = await callback(flow, {}, network(flow, { sub: networkSubject }));
  assert.equal(response.headers.get("Location"), "/#profile");
  return pair(response, "__Host-realms-session");
}

async function readSession(cookie, fetcher) {
  return hit("/api/session", { headers: { Cookie: cookie } }, fetcher);
}

test("unconfigured and mismatched origins fail closed, and start rejects cross-site requests", async () => {
  const noBinding = { ...env, CRASHOUT_OIDC_CLIENT_SECRET: "" };
  assert.deepEqual(await (await hit("/api/session", {}, undefined, noBinding)).json(), { loginAvailable: false, player: null });
  assert.equal((await hit("/api/auth/network/start", {}, undefined, noBinding)).status, 503);
  assert.equal((await hit("/api/auth/network/start", {}, undefined, { ...env, CRASHOUT_OIDC_REDIRECT_URI: "https://other.example" + CALLBACK })).status, 503);
  assert.equal((await hit("/api/auth/network/start", { headers: { "Sec-Fetch-Site": "cross-site" } })).status, 403);
});

test("signed Network callback supports returning accounts and rotates the browser session", async () => {
  const flow = await openFlow("decks");
  const login = await callback(flow, {}, network(flow));
  assert.equal(login.headers.get("Location"), "/#decks");
  const cookie = pair(login, "__Host-realms-session");
  const first = await (await readSession(cookie)).json();
  assert.deepEqual(Object.keys(first.player).sort(), ["displayName", "id"]);
  assert.equal(first.player.displayName, "REALMS player");

  const secondFlow = await openFlow("https://untrusted.example", cookie);
  const second = await callback(secondFlow, {}, network(secondFlow, { preferred_username: "Updated Handle" }));
  assert.equal(second.headers.get("Location"), "/#profile");
  const secondCookie = pair(second, "__Host-realms-session");
  assert.notEqual(secondCookie, cookie);
  assert.equal((await (await readSession(cookie)).json()).player, null);
  const returning = await (await readSession(secondCookie)).json();
  assert.equal(returning.player.id, first.player.id);
  assert.equal(returning.player.displayName, "Updated Handle");
  const stored = await db.prepare("SELECT token_hash FROM sessions WHERE player_id = ?").bind(returning.player.id).first();
  assert.notEqual(stored.token_hash, secondCookie.split("=")[1]);
});

test("wrong browser, state, replay, concurrent callback, missing and expired flows fail closed", async () => {
  const refused = () => assert.fail("An invalid flow must not exchange its code.");
  const flow = await openFlow();
  const other = await openFlow();
  const wrongBrowser = await callback({ ...flow, flow: other.flow }, {}, refused);
  const wrongState = await callback(flow, { state: other.query.get("state") }, refused);
  assert.equal(wrongBrowser.headers.get("Location"), "/?network=expired#profile");
  assert.equal(wrongState.headers.get("Location"), "/?network=expired#profile");
  const cancelled = await callback(other, { error: "access_denied" }, refused);
  assert.equal(cancelled.headers.get("Location"), "/?network=cancelled#profile");
  let exchanges = 0;
  const fetcher = (...args) => { exchanges++; return network(flow)(...args); };
  const responses = await Promise.all([callback(flow, {}, fetcher), callback(flow, {}, fetcher)]);
  assert.equal(exchanges, 1);
  assert.deepEqual(responses.map(response => response.headers.get("Location")).sort(), ["/#profile", "/?network=expired#profile"]);
  assert.equal((await callback(flow, {}, refused)).headers.get("Location"), "/?network=expired#profile");
  const stale = await openFlow();
  clock += 601_000;
  assert.equal((await callback(stale, {}, refused)).headers.get("Location"), "/?network=expired#profile");
  assert.equal((await hit(CALLBACK)).headers.get("Location"), "/?network=expired#profile");
});

test("rejects invalid nonce, issuer, audience, authorized party, expiration, and signature", async () => {
  const invalid = [
    [{ nonce: "wrong" }], [{ aud: "other-client" }], [{ aud: [clientId, "other-client"] }],
    [{ iss: "https://not-network.example" }], [{ azp: "other-client" }],
    [{ exp: now() / 1000 - 120 }], [{ sub: "fake-id" }], [{ nbf: now() / 1000 + 120 }],
    [{ iat: now() / 1000 - 900 }], [{ iat: now() / 1000 + 20 }],
    [{}, { key: (await generateKeyPair("ES256")).privateKey }]
  ];
  for (const [claims, options] of invalid) {
    const flow = await openFlow();
    const response = await callback(flow, {}, network(flow, claims, options));
    assert.equal(response.headers.get("Location"), "/?network=failed#profile");
    assert.equal(pair(response, "__Host-realms-session"), undefined);
  }
});

test("verifies ES256 and RS256 using keys fetched from the fixed Network JWKS endpoint", async () => {
  const rsa = await generateKeyPair("RS256", { extractable: true });
  for (const [alg, pair] of [["ES256", signing], ["RS256", rsa]]) {
    const kid = "test-" + alg;
    const key = { ...await exportJWK(pair.publicKey), kid, alg, use: "sig" };
    const claims = { iss: ISSUER, sub: subject, aud: clientId, iat: now() / 1000, exp: now() / 1000 + 120 };
    const token = await new SignJWT(claims).setProtectedHeader({ alg, kid }).sign(pair.privateKey);
    const fetcher = async (url, request) => {
      assert.equal(url, ISSUER + "/.well-known/jwks.json");
      assert.equal(request.redirect, "error");
      return Response.json({ keys: [key] });
    };
    const settings = { issuer: ISSUER, clientId, now, fetcher };
    assert.equal((await verifyNetworkToken(token, settings)).sub, subject);
    const unknownKey = await new SignJWT(claims).setProtectedHeader({ alg, kid: "other" }).sign(pair.privateKey);
    await assert.rejects(verifyNetworkToken(unknownKey, settings), /signing key/);
    await assert.rejects(verifyNetworkToken(token, { ...settings, fetcher: async () => Response.json({ keys: [key, key] }) }),
      /signing key/);
  }
});

test("an enabled central claim uses the verified OIDC proof and blocks on a refused mapping", async () => {
  const bindings = { ...env, CRASHOUT_CLAIM_IDENTITY: "true", CRASHOUT_REALMS_ADAPTER_KEY: "fixture-adapter-key" };
  const flow = await openFlow();
  const response = await callback(flow, {}, network(flow, {}, {
    claim(request) {
      const payload = JSON.parse(request.body);
      assert.equal(request.headers["x-crashout-adapter-key"], "fixture-adapter-key");
      assert.equal(payload.game_key, "realms");
      assert.equal(payload.nonce, flow.query.get("nonce"));
      assert.match(payload.external_player_id, /^[a-f0-9-]{36}$/);
      assert.match(payload.id_token, /^[\w-]+\.[\w-]+\.[\w-]+$/);
      return Response.json({ error: "destination_not_ready" }, { status: 409 });
    }
  }), bindings);
  assert.equal(response.headers.get("Location"), "/?network=failed#profile");
  assert.equal(pair(response, "__Host-realms-session"), undefined);

  const confirmed = await openFlow();
  const accepted = await callback(confirmed, {}, network(confirmed, {}, {
    claim() { return Response.json({ linked: true }); }
  }), bindings);
  assert.equal(accepted.headers.get("Location"), "/#profile");
  assert.ok(pair(accepted, "__Host-realms-session"));
});

test("expires and renews against the Network, revokes on subject changes, and logs out locally", async () => {
  let flow = await openFlow();
  let response = await callback(flow, {}, network(flow, {}, { expires: 30 }));
  const cookie = pair(response, "__Host-realms-session");
  clock += 31_000;
  let refreshCalls = 0;
  const refresh = async (url, request) => {
    refreshCalls++;
    if (url.endsWith("/oauth/userinfo")) return Response.json({ sub: subject });
    assert.equal(request.body.get("grant_type"), "refresh_token");
    assert.equal(request.body.get("refresh_token"), "provider-refresh");
    return Response.json({ access_token: "renewed-access", refresh_token: "rotated-refresh", expires_in: 35 });
  };
  assert.ok((await (await readSession(cookie, refresh)).json()).player);
  assert.equal(refreshCalls, 2);
  clock += 36_000;
  const wrongUser = await readSession(cookie, async () => Response.json({
    id_token: await idToken({ sub: otherSubject }), access_token: "renewed-access", expires_in: 60
  }));
  assert.equal((await wrongUser.json()).player, null);

  flow = await openFlow();
  response = await callback(flow, {}, network(flow));
  const liveCookie = pair(response, "__Host-realms-session");
  assert.equal((await hit("/api/auth/logout", { method: "POST", headers: { Cookie: liveCookie, Origin: "https://other.example" } })).status, 403);
  assert.equal((await hit("/api/auth/logout", { method: "POST", headers: { Cookie: liveCookie, Origin: origin } })).status, 204);
  assert.equal((await (await readSession(liveCookie)).json()).player, null);

  const oldSession = await sessionFor();
  clock += 7 * 24 * 60 * 60 * 1000 + 1000;
  assert.equal((await (await readSession(oldSession)).json()).player, null);
});

test("syncs real drafts per player, validates copies, and rejects stale concurrent edits", async () => {
  const owner = await sessionFor();
  const other = await sessionFor(otherSubject);
  const deckId = randomUUID();
  const deck = { name: "Formation Draft", realm: "upper-strata", cards: ["ELI-001", "ELI-001", "ELI-021"], revision: 0 };
  const save = (draft, cookie = owner, requestOrigin = origin) => hit("/api/decks/" + deckId, {
    method: "PUT", headers: { Cookie: cookie, Origin: requestOrigin, "Content-Type": "application/json" },
    body: JSON.stringify(draft)
  });
  assert.equal((await hit("/api/decks")).status, 401);
  assert.equal((await save(deck, owner, "https://other.example")).status, 403);
  assert.equal((await save({ ...deck, cards: ["ELI-021", "ELI-021"] })).status, 422);
  assert.equal((await save({ ...deck, realm: "deadlands" })).status, 422);
  const created = await save(deck);
  assert.equal(created.status, 201);
  const result = await created.json();
  assert.equal(result.draft.revision, 1);
  assert.equal(result.validation.complete, false);
  assert.deepEqual(result.draft.cards, deck.cards);
  assert.deepEqual(await (await hit("/api/decks", { headers: { Cookie: other } })).json(), { drafts: [] });
  assert.equal((await save({ ...deck, revision: 1 }, other)).status, 409);
  const edits = await Promise.all([save({ ...deck, name: "Rename", revision: 1 }), save({ ...deck, name: "Other edit", revision: 1 })]);
  assert.deepEqual(edits.map(item => item.status).sort(), [200, 409]);
  const list = await (await hit("/api/decks", { headers: { Cookie: owner } })).json();
  assert.equal(list.drafts.length, 1);
  assert.equal(list.drafts[0].revision, 2);
  assert.equal((await save({ ...deck, name: list.drafts[0].name, revision: 1 })).status, 200);
});

test("two authenticated players match, exchange real actions, reconnect, and receive private history", async () => {
  const bindings = { ...env, REALMS_FORMATION_PLAYTEST: "true" };
  const first = await sessionFor();
  const second = await sessionFor(otherSubject);
  const outsider = await sessionFor("3410699e-afd6-4b8b-93cc-a51f1041fc57");
  const call = (path, session, method = "GET", data) => hit("/api/playtest/" + path, {
    method, headers: { Cookie: session, Origin: origin, "Content-Type": "application/json" },
    ...(data && { body: JSON.stringify(data) })
  }, undefined, bindings);
  const queue = (session, method) => call("queue", session, method);
  assert.equal((await hit("/api/playtest/queue", { headers: { Cookie: first } })).status, 404);
  assert.equal((await hit("/api/playtest/queue", {}, undefined, bindings)).status, 401);
  assert.deepEqual(await (await queue(first, "POST")).json(), { match: null, queued: true });
  assert.deepEqual(await (await queue(first, "DELETE")).json(), { match: null, queued: false });
  const joining = await Promise.all([queue(first, "POST"), queue(second, "POST")]);
  assert.ok(joining.every(response => response.status === 200));

  const [one, two] = await Promise.all([queue(first).then(response => response.json()), queue(second).then(response => response.json())]);
  const active = one.match.yourTurn ? first : second;
  const waiting = one.match.yourTurn ? second : first;
  const id = one.match.id;
  assert.equal(two.match.id, id);
  assert.equal(Number(one.match.yourTurn) + Number(two.match.yourTurn), 1);
  assert.equal(one.match.you.hand.length, 5);
  assert.equal(two.match.you.hand.length, 5);
  assert.equal(one.match.opponent.handCount, 5);
  assert.ok(!("hand" in one.match.opponent) && !("deck" in one.match.opponent) && !("seed" in one.match));
  assert.equal((await call("matches/" + id, outsider)).status, 404);
  const activePath = "matches/" + id + "/commands";
  const serverMatch = await db.prepare("SELECT state_json FROM formation_matches WHERE id = ?").bind(id).first();
  const testState = JSON.parse(serverMatch.state_json);
  const testPlayer = testState.players[testState.active];
  // Give the active seat a known card in this scenario so combat never depends on shuffle.
  testPlayer.hand = ["ELI-001", ...testPlayer.hand.slice(1)];
  await db.prepare("UPDATE formation_matches SET state_json = ? WHERE id = ?").bind(JSON.stringify(testState), id).run();

  const deployed = await call(activePath, active, "POST", { id: randomUUID(), revision: 0, type: "play", card: "ELI-001" });
  assert.equal(deployed.status, 200);
  const deployedView = (await deployed.json()).match;
  assert.equal(deployedView.you.board.length, 1);
  assert.equal((await (await call("matches/" + id, waiting)).json()).match.opponent.board[0].cardId, "ELI-001");
  const attacked = await call(activePath, active, "POST", {
    id: randomUUID(), revision: 1, type: "attack", attacker: deployedView.you.board[0].entityId, target: null
  });
  assert.equal(attacked.status, 200);
  assert.equal((await attacked.json()).match.opponent.health, 18);
  const end = { id: randomUUID(), revision: 2, type: "endTurn" };
  assert.equal((await call(activePath, waiting, "POST", end)).status, 422);
  const result = await Promise.all([call(activePath, active, "POST", end), call(activePath, active, "POST", end)]);
  assert.ok(result.every(response => response.status === 200));
  const replayed = await result[1].json();
  assert.equal(replayed.match.revision, 3);
  assert.equal(replayed.match.turn, 2);
  assert.equal(replayed.match.yourTurn, false);
  assert.equal((await call(activePath, active, "POST", { ...end, type: "concede" })).status, 409);

  const reconnect = await (await call("matches/" + id, waiting)).json();
  assert.equal(reconnect.match.revision, 3);
  assert.equal(reconnect.match.yourTurn, true);
  assert.equal((await call(activePath, waiting, "POST", { id: randomUUID(), revision: 3, type: "play", card: "ELI-999" })).status, 422);
  const finished = await (await call(activePath, waiting, "POST", { id: randomUUID(), revision: 3, type: "concede" })).json();
  assert.equal(finished.match.result, "loss");
  assert.equal((await (await call("matches/" + id, active)).json()).match.result, "win");
  assert.equal((await (await call("history", active)).json()).matches[0].result, "win");
  assert.equal((await (await call("history", waiting)).json()).matches[0].result, "loss");
  assert.deepEqual((await (await call("history", outsider)).json()).matches, []);
  assert.deepEqual(await (await queue(active)).json(), { match: null, queued: false });
  const persisted = await db.prepare("SELECT COUNT(*) AS count FROM formation_commands WHERE match_id = ?").bind(id).first();
  assert.equal(persisted.count, 4);
});
