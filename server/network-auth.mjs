import { base64url, createRemoteJWKSet, jwtVerify } from "jose";
import { cookie, json, readCookie, redirect } from "./http.mjs";

export const ISSUER = "https://qcmfnkuyinhfdxnuvneb.supabase.co/auth/v1";
const CLAIM_URL = "https://qcmfnkuyinhfdxnuvneb.supabase.co/functions/v1/claim-destination-identity";
export const CALLBACK = "/api/auth/network/callback";
const FLOW_COOKIE = "__Host-realms-flow";
const SESSION_COOKIE = "__Host-realms-session";
const FLOW_SECONDS = 600;
const SESSION_SECONDS = 7 * 24 * 60 * 60;
const tokenPattern = /^[A-Za-z0-9_-]{43}$/;
const subjectPattern = /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const routes = new Set(["home", "collection", "decks", "play", "store", "profile", "play/online"]);
const keys = createRemoteJWKSet(new URL(ISSUER + "/.well-known/jwks.json"), { timeoutDuration: 5000 });
const encoder = new TextEncoder();

function randomToken(size = 32) {
  return base64url.encode(crypto.getRandomValues(new Uint8Array(size)));
}

async function digest(input) {
  return base64url.encode(new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(input))));
}

export function enabled(env, url) {
  return Boolean(env.REALMS_DB && env.CRASHOUT_OIDC_CLIENT_ID && env.CRASHOUT_OIDC_CLIENT_SECRET
    && url.protocol === "https:" && env.CRASHOUT_OIDC_REDIRECT_URI === url.origin + CALLBACK
    && (env.CRASHOUT_CLAIM_IDENTITY !== "true" || env.CRASHOUT_REALMS_ADAPTER_KEY));
}

export function createAuth(env, { fetcher = fetch, verificationKeys = keys, now = Date.now } = {}) {
  const db = env.REALMS_DB;
  const clientId = env.CRASHOUT_OIDC_CLIENT_ID;
  const callbackUri = env.CRASHOUT_OIDC_REDIRECT_URI;

  async function exchange(parameters) {
    const credentials = btoa(encodeURIComponent(clientId) + ":" + encodeURIComponent(env.CRASHOUT_OIDC_CLIENT_SECRET));
    const response = await fetcher(ISSUER + "/oauth/token", {
      method: "POST",
      redirect: "error",
      headers: { Authorization: "Basic " + credentials, "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(parameters),
      signal: AbortSignal.timeout(8000)
    });
    if (!response.ok) {
      const error = new Error("Network token exchange failed.");
      error.permanent = [400, 401, 403].includes(response.status);
      throw error;
    }
    const tokens = await response.json();
    if (typeof tokens.access_token !== "string" || !tokens.access_token || !Number.isSafeInteger(tokens.expires_in)
        || tokens.expires_in < 1 || tokens.expires_in > SESSION_SECONDS) {
      throw new Error("Invalid Network session.");
    }
    return tokens;
  }

  async function verify(token) {
    const { payload } = await jwtVerify(token, verificationKeys, {
      issuer: ISSUER, audience: clientId, algorithms: ["ES256", "RS256"],
      requiredClaims: ["exp", "iat", "sub"], maxTokenAge: "10m", clockTolerance: 10,
      currentDate: new Date(now())
    });
    if (!subjectPattern.test(payload.sub) || (payload.azp !== undefined && payload.azp !== clientId)
        || (Array.isArray(payload.aud) && payload.aud.length > 1 && payload.azp !== clientId)) {
      throw new Error("Invalid Network identity.");
    }
    return payload;
  }

  async function start(request, url) {
    if (request.headers.get("Sec-Fetch-Site") === "cross-site") {
      return json({ error: "Start sign-in from REALMS." }, 403);
    }
    const browser = randomToken();
    const state = randomToken();
    const nonce = randomToken();
    const verifier = randomToken(48);
    const route = url.searchParams.get("return");
    const expires = now() + FLOW_SECONDS * 1000;
    await db.batch([
      db.prepare("DELETE FROM oauth_flows WHERE expires_at <= ?").bind(now()),
      db.prepare("DELETE FROM sessions WHERE expires_at <= ?").bind(now()),
      db.prepare("INSERT INTO oauth_flows VALUES (?, ?, ?, ?, ?, ?)")
        .bind(await digest(browser), await digest(state), nonce, verifier, routes.has(route) ? route : "profile", expires)
    ]);
    const authorize = new URL(ISSUER + "/oauth/authorize");
    authorize.search = new URLSearchParams({
      client_id: clientId, response_type: "code", redirect_uri: callbackUri, scope: "openid profile",
      state, nonce, code_challenge: await digest(verifier), code_challenge_method: "S256"
    });
    return redirect(authorize, cookie(FLOW_COOKIE, browser, FLOW_SECONDS));
  }

  async function callback(request, url) {
    const clearFlow = cookie(FLOW_COOKIE, "", 0);
    const fail = reason => redirect("/?network=" + reason + "#profile", clearFlow);
    const browser = readCookie(request, FLOW_COOKIE);
    const state = url.searchParams.get("state");
    if (!tokenPattern.test(browser ?? "") || !tokenPattern.test(state ?? "")) return fail("expired");
    const flow = await db.prepare(
      "DELETE FROM oauth_flows WHERE browser_hash = ? AND state_hash = ? AND expires_at > ? RETURNING nonce, verifier, return_route"
    ).bind(await digest(browser), await digest(state), now()).first();
    if (!flow) return fail("expired");
    if (url.searchParams.get("error") === "access_denied") return fail("cancelled");
    const code = url.searchParams.get("code");
    if (url.searchParams.has("error") || !code || code.length > 2048) return fail("failed");

    try {
      const tokens = await exchange({
        grant_type: "authorization_code", code, redirect_uri: callbackUri, code_verifier: flow.verifier
      });
      const claims = await verify(tokens.id_token);
      if (claims.nonce !== flow.nonce) return fail("failed");
      const subject = claims.sub.toLowerCase();
      const name = [claims.preferred_username, claims.name].find(value => typeof value === "string" && value.trim());
      const player = await db.prepare(`
        INSERT INTO players (id, network_subject, display_name, created_at) VALUES (?, ?, ?, ?)
        ON CONFLICT(network_subject) DO UPDATE SET display_name = excluded.display_name
        RETURNING id
      `).bind(crypto.randomUUID(), subject, name?.trim().slice(0, 48) || "CrashØut player", now()).first();

      if (env.CRASHOUT_CLAIM_IDENTITY === "true") {
        const claim = await fetcher(CLAIM_URL, {
          method: "POST", redirect: "error", signal: AbortSignal.timeout(5000),
          headers: { "Content-Type": "application/json", "x-crashout-adapter-key": env.CRASHOUT_REALMS_ADAPTER_KEY },
          body: JSON.stringify({ game_key: "realms", external_player_id: player.id, id_token: tokens.id_token, nonce: flow.nonce })
        });
        if (!claim.ok) return fail("failed");
      }

      const handle = randomToken();
      const previous = readCookie(request, SESSION_COOKIE);
      const timestamp = now();
      const statements = [db.prepare(`
        INSERT INTO sessions (token_hash, player_id, expires_at, network_expires_at, network_refresh_token)
        VALUES (?, ?, ?, ?, ?)
      `).bind(await digest(handle), player.id, timestamp + SESSION_SECONDS * 1000,
        timestamp + tokens.expires_in * 1000, refreshToken(tokens))];
      if (tokenPattern.test(previous ?? "")) {
        statements.push(db.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(await digest(previous)));
      }
      await db.batch(statements);
      return redirect("/#" + flow.return_route, cookie(SESSION_COOKIE, handle, SESSION_SECONDS), clearFlow);
    } catch {
      return fail("failed");
    }
  }

  async function session(request) {
    const handle = readCookie(request, SESSION_COOKIE);
    if (!tokenPattern.test(handle ?? "") || !db) return null;
    const hash = await digest(handle);
    const timestamp = now();
    const row = await db.prepare(`
      SELECT s.*, p.network_subject, p.display_name FROM sessions s
      JOIN players p ON p.id = s.player_id WHERE token_hash = ? AND expires_at > ?
    `).bind(hash, timestamp).first();
    if (!row) return null;
    if (row.network_expires_at <= timestamp) {
      if (!row.network_refresh_token) return null;
      if (!await refresh(row, timestamp)) return null;
    }
    return { id: row.player_id, displayName: row.display_name };
  }

  async function refresh(row, timestamp) {
    const lockUntil = timestamp + 20_000;
    const locked = await db.prepare(`
      UPDATE sessions SET refresh_lock_until = ? WHERE token_hash = ? AND network_expires_at <= ?
      AND expires_at > ? AND refresh_lock_until <= ? RETURNING token_hash
    `).bind(lockUntil, row.token_hash, timestamp, timestamp, timestamp).first();
    if (!locked) {
      const latest = await db.prepare("SELECT network_expires_at FROM sessions WHERE token_hash = ? AND expires_at > ?")
        .bind(row.token_hash, now()).first();
      if (!latest) return false;
      if (latest.network_expires_at > now()) return true;
      throw new Error("Network session renewal is in progress.");
    }
    try {
      const tokens = await exchange({ grant_type: "refresh_token", refresh_token: row.network_refresh_token });
      let subject;
      if (tokens.id_token) {
        subject = (await verify(tokens.id_token)).sub;
      } else {
        const userinfo = await fetcher(ISSUER + "/oauth/userinfo", {
          headers: { Authorization: "Bearer " + tokens.access_token }, redirect: "error", signal: AbortSignal.timeout(5000)
        });
        if (!userinfo.ok) throw new Error("Network userinfo is unavailable.");
        subject = (await userinfo.json()).sub;
      }
      if (typeof subject !== "string" || subject.toLowerCase() !== row.network_subject) {
        await db.prepare("DELETE FROM sessions WHERE token_hash = ? AND refresh_lock_until = ?")
          .bind(row.token_hash, lockUntil).run();
        return false;
      }
      return Boolean(await db.prepare(`
        UPDATE sessions SET network_expires_at = ?, network_refresh_token = ?, refresh_lock_until = 0
        WHERE token_hash = ? AND refresh_lock_until = ? AND expires_at > ? RETURNING token_hash
      `).bind(now() + tokens.expires_in * 1000, refreshToken(tokens), row.token_hash, lockUntil, now()).first());
    } catch (error) {
      if (error.permanent) {
        await db.prepare("DELETE FROM sessions WHERE token_hash = ? AND refresh_lock_until = ?")
          .bind(row.token_hash, lockUntil).run();
        return false;
      }
      throw error;
    } finally {
      await db.prepare("UPDATE sessions SET refresh_lock_until = 0 WHERE token_hash = ? AND refresh_lock_until = ?")
        .bind(row.token_hash, lockUntil).run();
    }
  }

  async function logout(request) {
    const handle = readCookie(request, SESSION_COOKIE);
    if (tokenPattern.test(handle ?? "") && db) {
      await db.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(await digest(handle)).run();
    }
    return new Response(null, {
      status: 204, headers: { "Cache-Control": "no-store", "Set-Cookie": cookie(SESSION_COOKIE, "", 0) }
    });
  }

  return { start, callback, session, logout };
}

function refreshToken(tokens) {
  return typeof tokens.refresh_token === "string" ? tokens.refresh_token : null;
}
