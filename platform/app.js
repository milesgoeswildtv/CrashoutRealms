import { getMatchHistory, getSession, signOut } from "./services/realms-api.mjs";
import { mountOnlineFormation } from "./game/online-formation.js";
import { renderFormationLab } from "./game/formation-lab.js";
import { renderDeckWorkshop, getActiveDeck, setDeckPlayer } from "./game/deck-workshop.js";

const ROUTES = Object.freeze({
  home: { label: "HOME", title: "THE WORLD IS OPENING", description: "Your place in the REALMS universe. Build your collection, shape your decks, and enter the arena as the worlds come online.", state: "FOUNDATION" },
  collection: { label: "COLLECTION", title: "YOUR COLLECTION", description: "Every card you own, every variant you discover, and every Realm you explore will live here.", state: "COLLECTION SERVICE PENDING" },
  decks: { label: "DECKS", title: "DECK WORKSHOP", description: "Build a deck draft and sync it with your CrashØut account.", state: "DECK WORKSHOP" },
  play: { label: "PLAY", title: "ENTER THE ARENA", description: "Bot matches, private challenges, and competitive queues belong here. Matchmaking will only open when the authoritative match service is ready.", state: "MATCH SERVICE NOT CONNECTED" },
  store: { label: "STORE", title: "THE MARKET", description: "Packs, card acquisition, and purchases will use the Crashout economy integration. No prices, currencies, or purchase actions are fabricated in this foundation.", state: "ECONOMY CONNECTION PENDING" },
  profile: { label: "PROFILE", title: "PLAYER PROFILE", description: "Your Crashout identity, player record, progression, match history, and social connections will be presented here.", state: "CRASHOUT IDENTITY NOT CONNECTED" }
});

const view = document.querySelector("#view");
const sectionLabel = document.querySelector("#section-label");
const navLinks = [...document.querySelectorAll("[data-route]")];
const accountButton = document.querySelector("#account-state");
const accountDialog = document.querySelector("#account-dialog");
const authMessage = document.querySelector("#auth-message");
const networkLogin = document.querySelector("#network-login");
const signOutButton = document.querySelector("#sign-out");
let session = { loginAvailable: false, player: null };
let sessionError = false;
let sessionRevision = 0;
let unmountOnline = null;
const onlineRoute = () => location.hash === "#play/online";

function currentRoute() {
  const route = location.hash.replace(/^#\/?/, "").split("/")[0];
  return Object.hasOwn(ROUTES, route) ? route : "home";
}
function tile(symbol, title, copy, state, locked = false) {
  return `<article class="tile${locked ? " locked" : ""}">
    <div><span class="symbol" aria-hidden="true">${symbol}</span><h3>${title}</h3><p>${copy}</p></div>
    <span class="state">${state}</span>
  </article>`;
}
function homeView() {
  return `<section class="hero"><div class="hero-copy"><div class="eyebrow">A CRASHOUT WORLD · TRADING CARD GAME</div>
    <h1>ENTER<br>THE REALMS.</h1><p>The Eliteborn Formation Lab is playable now. Build four Forces, combine them into living battlefield laws, and break formations in combat.</p>
  </div><span class="hero-tag">NO SAFE ROUTES</span></section>
  <div class="section-head"><div><div class="eyebrow">YOUR WORLD</div><h2>THE PLAYER HUB</h2></div><p>ELITEBORN FORMATION LAB · PLAYABLE TEST BUILD</p></div>
  <section class="grid" aria-label="REALMS destinations">
    ${tile("▤","COLLECTION","Browse owned cards and discover the full catalogue.","SERVICE PENDING",true)}
    ${tile("▱","DECK WORKSHOP","Build and sync card-list drafts.","DECK WORKSHOP")}
    ${tile("⚔","THE ARENA","Play the Eliteborn Formation Lab against a scripted rival.","FORMATION LAB LIVE",true)}
  </section>
  <div class="section-head"><div><div class="eyebrow">COMING ONLINE</div><h2>THE REST OF THE WORLD</h2></div></div>
  <section class="grid" aria-label="More platform services">
    ${tile("◇","MARKET","Card acquisition and Crashout-backed purchases.","ECONOMY PENDING",true)}
    ${tile("◎","PLAYER RECORD","Profile, progression, match history, and social identity.","IDENTITY SERVICE",true)}
    ${tile("⌘","REALM ATLAS","Explore the five worlds and their current inhabitants.","CANON IN PROGRESS",true)}
  </section>
  <div class="notice">Sign in through CrashØut Network to sync your deck drafts across devices.</div>`;
}
function routeView(route) {
  if (route === "home") return homeView();
  if (route === "play") {
    if (!onlineRoute()) return '<div id="formation-lab-root"></div>';
    if (session.playtest && session.player) return '<div id="online-formation"></div>';
    return `<h1 class="page-title">ONLINE FORMATION LAB</h1><p class="page-lead">${session.playtest
      ? 'Log in with CrashØut Network to join the playtest.'
      : 'The online Formation playtest is unavailable on this deployment.'}</p>
      ${session.playtest ? '<a class="primary-button" href="/api/auth/network/start?return=play%2Fonline">LOG IN</a>' : ""}
      <p><a href="#play">Open the local Formation Lab</a></p>`;
  }
  if (route === "decks") return `<div id="deck-workshop-root"></div>`;
  const item = ROUTES[route];
  if (route === "profile") {
    if (!session.player) {
      return `<h1 class="page-title">PLAYER PROFILE</h1><p class="page-lead">${session.loginAvailable ? "Log in with CrashØut Network to view your profile." : "CrashØut Network sign-in is unavailable on this deployment."}</p>
        ${session.loginAvailable ? '<a class="primary-button" href="/api/auth/network/start?return=profile">LOG IN</a>' : ""}`;
    }
    return `<h1 class="page-title">${escapeHtml(session.player.displayName)}</h1>
      <section class="profile-grid"><article class="profile-card"><span class="eyebrow">REALMS PLAYER ID</span>
        <strong>${escapeHtml(session.player.id)}</strong><small>Signed in with CrashØut Network</small></article></section>
      <p class="page-lead">Find your synced drafts in <a href="#decks">Deck Workshop</a>.</p>
      ${session.playtest ? '<section id="match-history" class="notice"><h2>FORMATION PLAYTEST HISTORY</h2><p>Loading matches…</p></section>'
        : '<p class="page-lead">Match history opens with multiplayer.</p>'}`;
  }
  return `<div class="eyebrow">REALMS / ${item.label}</div><h1 class="page-title">${item.title}</h1>
    <p class="page-lead">${item.description}</p>
    <p class="notice">${item.state}</p>`;
}
function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, character => ({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;" })[character]);
}
async function renderMatchHistory(section) {
  const details = section.querySelector("p");
  try {
    const history = await getMatchHistory();
    if (!history.length) { details.textContent = "No completed playtest matches."; return; }
    const entries = document.createElement("ul");
    const date = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
    for (const match of history) {
      const item = document.createElement("li");
      item.textContent = (match.result === "win" ? "Victory" : "Defeat") + " · " + date.format(match.finishedAt);
      entries.append(item);
    }
    details.replaceWith(entries);
  } catch (error) {
    details.textContent = error.message;
  }
}
function render() {
  unmountOnline?.();
  unmountOnline = null;
  const route = currentRoute(), item = ROUTES[route];
  sectionLabel.textContent = item.label;
  view.innerHTML = routeView(route);
  if (route === "play" && !onlineRoute()) {
    renderFormationLab(getActiveDeck());
    if (session.playtest) {
      const link = document.createElement("a");
      link.href = "#play/online";
      link.className = "primary-button online-entry";
      link.textContent = "PLAY ONLINE FORMATION LAB";
      view.prepend(link);
    }
  }
  const online = view.querySelector("#online-formation");
  if (online) unmountOnline = mountOnlineFormation(online);
  const history = view.querySelector("#match-history");
  if (history) void renderMatchHistory(history);
  if (route === "decks") renderDeckWorkshop();
  navLinks.forEach(link => {
    if (link.dataset.route === route) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  });
  document.title = `REALMS — ${item.label === "HOME" ? "Crashout" : item.label}`;
}
function setMessage(message, kind = "info") {
  authMessage.textContent = message;
  authMessage.dataset.kind = kind;
}
function updateAccountUI() {
  const status = document.querySelector("#identity-status");
  status.textContent = sessionError ? "CRASHØUT NETWORK UNREACHABLE" : session.loginAvailable ? "CRASHØUT NETWORK SIGN-IN" : "SIGN-IN UNAVAILABLE";
  status.dataset.state = session.loginAvailable ? "ready" : "pending";
  networkLogin.hidden = !session.loginAvailable || Boolean(session.player);
  networkLogin.href = "/api/auth/network/start?return=" + encodeURIComponent(onlineRoute() ? "play/online" : currentRoute());
  signOutButton.hidden = !session.player;

  const name = session.player?.displayName;
  accountButton.querySelector(".avatar").textContent = name?.slice(0, 1).toUpperCase() || "?";
  accountButton.querySelector("b").textContent = name || "Log in";
  accountButton.querySelector("small").textContent = name ? "CrashØut Network" : "CrashØut account";
}

async function refreshIdentity() {
  const revision = ++sessionRevision;
  try {
    const next = await getSession();
    if (revision !== sessionRevision) return;
    const playerChanged = next.player?.id !== session.player?.id;
    const playtestChanged = next.playtest !== session.playtest;
    session = next;
    setDeckPlayer(next.player?.id ?? null);
    sessionError = false;
    if (currentRoute() === "profile" || (playerChanged && currentRoute() === "decks")
        || (currentRoute() === "play" && (playtestChanged || (onlineRoute() && playerChanged)))) render();
  } catch {
    if (revision !== sessionRevision) return;
    sessionError = true;
  }
  updateAccountUI();
}

accountButton.addEventListener("click", () => {
  setMessage(session.player ? "Your REALMS session is active." : session.loginAvailable
    ? "Log in or create an account on CrashØut Network."
    : "CrashØut Network sign-in is unavailable on this deployment.");
  accountDialog.showModal();
});
signOutButton.addEventListener("click", async () => {
  signOutButton.disabled = true;
  try {
    await signOut();
    await refreshIdentity();
    setMessage("Signed out of REALMS.");
  } catch {
    setMessage("Sign-out failed. Try again.", "error");
  } finally {
    signOutButton.disabled = false;
  }
});
document.querySelector("#close-account").addEventListener("click", () => accountDialog.close());
window.addEventListener("hashchange", () => { render(); updateAccountUI(); });
window.addEventListener("pageshow", event => { if (event.persisted) void refreshIdentity(); });
window.addEventListener("focus", refreshIdentity);

const initialUrl = new URL(location.href);
const networkResult = initialUrl.searchParams.get("network");
if (networkResult) {
  initialUrl.searchParams.delete("network");
  history.replaceState(null, "", initialUrl);
}
if (!location.hash) history.replaceState(null, "", "#home");
render();
updateAccountUI();
void refreshIdentity();

const loginFeedback = {
  expired: "Your sign-in request expired. Start again from REALMS.",
  cancelled: "CrashØut Network sign-in was cancelled.",
  failed: "CrashØut Network could not complete sign-in. Try again."
};
if (Object.hasOwn(loginFeedback, networkResult)) {
  accountDialog.showModal();
  setMessage(loginFeedback[networkResult], "error");
}
