import { deckIdPattern, listDrafts, saveDraft } from "./decks.mjs";
import { CALLBACK, createAuth, enabled } from "./network-auth.mjs";
import { getMatch, joinQueue, leaveQueue, matchHistory, queueStatus, submitCommand } from "./formation-matches.mjs";
import { json, sameOrigin } from "./http.mjs";

export async function handleRequest(request, env, dependencies = {}) {
  const url = new URL(request.url);
  const path = url.pathname;
  const method = request.method;
  const available = enabled(env, url);
  const auth = createAuth(env, dependencies);
  const playtest = available && env.REALMS_FORMATION_PLAYTEST === "true";
  const now = dependencies.now ?? Date.now;
  const methodNotAllowed = allow => json({ error: "Method not allowed." }, 405, { Allow: allow });

  try {
    if (path === "/api/auth/network/start" || path === CALLBACK) {
      if (method !== "GET") return methodNotAllowed("GET");
      if (!available) return json({ error: "CrashØut Network sign-in is unavailable on this origin." }, 503);
      return await (path === CALLBACK ? auth.callback(request, url) : auth.start(request, url));
    }
    if (path === "/api/auth/logout") {
      if (method !== "POST") return methodNotAllowed("POST");
      if (!sameOrigin(request)) return json({ error: "Request origin does not match REALMS." }, 403);
      return await auth.logout(request);
    }
    if (path === "/api/session") {
      if (method !== "GET") return methodNotAllowed("GET");
      return json({ loginAvailable: available, player: available ? await auth.session(request) : null, ...(playtest && { playtest }) });
    }
    const deckId = path.startsWith("/api/decks/") ? path.slice("/api/decks/".length) : "";
    if (path === "/api/decks" || deckIdPattern.test(deckId)) {
      if (method !== (deckId ? "PUT" : "GET")) return methodNotAllowed(deckId ? "PUT" : "GET");
      if (deckId && !sameOrigin(request)) return json({ error: "Request origin does not match REALMS." }, 403);
      const player = available ? await auth.session(request) : null;
      if (!player) return json({ error: "Sign in to CrashØut Network to access your synced drafts." }, 401);
      return await (deckId
        ? saveDraft(request, env.REALMS_DB, player.id, deckId, now)
        : listDrafts(env.REALMS_DB, player.id));
    }
    if (playtest && path.startsWith("/api/playtest/")) {
      const [, , , resource, matchId, action] = path.split("/");
      if (!["queue", "history", "matches"].includes(resource) || /\/$/.test(path)
          || (resource === "matches" ? !deckIdPattern.test(matchId ?? "") : Boolean(matchId))
          || (action && action !== "commands") || path.split("/").length > 6) {
        return json({ error: "Unknown playtest route." }, 404);
      }
      const allowed = resource === "queue" ? ["GET", "POST", "DELETE"] : [action ? "POST" : "GET"];
      if (!allowed.includes(method)) return methodNotAllowed(allowed.join(", "));
      if (method !== "GET" && !sameOrigin(request)) return json({ error: "Request origin does not match REALMS." }, 403);
      const player = await auth.session(request);
      if (!player) return json({ error: "Sign in to CrashØut Network to join the Formation playtest." }, 401);
      if (resource === "history") return await matchHistory(env.REALMS_DB, player.id);
      if (resource === "matches") return await (action
        ? submitCommand(request, env.REALMS_DB, player.id, matchId, now)
        : getMatch(env.REALMS_DB, player.id, matchId));
      if (method === "POST") return await joinQueue(env.REALMS_DB, player.id, now);
      if (method === "DELETE") return await leaveQueue(env.REALMS_DB, player.id, now);
      return await queueStatus(env.REALMS_DB, player.id, now);
    }
    return json({ error: "Unknown API route." }, 404);
  } catch {
    return json({ error: "REALMS could not complete the request. Try again." }, 503);
  }
}
