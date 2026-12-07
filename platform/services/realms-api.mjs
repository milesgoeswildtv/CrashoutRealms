async function request(path, options) {
  const response = await fetch(path, {
    credentials: "same-origin",
    headers: { Accept: "application/json" },
    ...options
  });
  if (response.status === 204) return null;
  const data = await response.json();
  if (!response.ok) throw Object.assign(new Error(data.error || "REALMS service unavailable."), { data });
  return data;
}

export const getSession = () => request("/api/session");
export const signOut = () => request("/api/auth/logout", { method: "POST" });
export const listDrafts = async () => (await request("/api/decks")).drafts;
export const saveDraft = async ({ id, name, realm, cards, revision }) => (await request("/api/decks/" + id, {
  method: "PUT",
  headers: { Accept: "application/json", "Content-Type": "application/json" },
  body: JSON.stringify({ name, realm, cards, revision })
})).draft;

export const getQueue = () => request("/api/playtest/queue");
export const joinQueue = () => request("/api/playtest/queue", { method: "POST" });
export const exitQueue = () => request("/api/playtest/queue", { method: "DELETE" });
export const getMatch = async id => (await request("/api/playtest/matches/" + id)).match;
export const getMatchHistory = async () => (await request("/api/playtest/history")).matches;
export const sendAction = async (id, action) => (await request("/api/playtest/matches/" + id + "/commands", {
  method: "POST", headers: { Accept: "application/json", "Content-Type": "application/json" },
  body: JSON.stringify(action)
})).match;
