import { ELITEBORN_CARDS } from "./eliteborn-catalogue.mjs";

import { REALM_CATALOGUE } from "./realms.mjs";
import { copyLimitFor, validateDeck } from "./deck-validation.mjs";
import { listDrafts, saveDraft } from "../services/realms-api.mjs";
const STORAGE_KEY="crashout.realms.deck-workshop.v1";
const safeRead=()=>{try{return JSON.parse(localStorage.getItem(STORAGE_KEY)||"null");}catch{return null;}};
const safeWrite=value=>{try{localStorage.setItem(STORAGE_KEY,JSON.stringify(value));return true;}catch{return false;}};
const saved = safeRead();
let localDraft = {
  name: typeof saved?.name === "string" ? saved.name.slice(0, 48) : "My First Deck",
  realm: typeof saved?.realm === "string" ? saved.realm : "",
  cards: Array.isArray(saved?.cards) ? saved.cards.filter(id => typeof id === "string") : []
};
let draft = localDraft;
let statusMessage = "The local draft stays on this device.";
let cloudPlayer = null;
let cloudDrafts = [];
let cloudEdits = new Map();
let pendingDraftId = null;
let busy = false;
let searchQuery="",forceFilter="ALL",typeFilter="ALL";
const root=document.querySelector("#view");
const escapeHtml=value=>String(value).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const selectedRealm=()=>REALM_CATALOGUE.find(r=>r.id===draft.realm)||null;
const counts=()=>draft.cards.reduce((acc,id)=>(acc[id]=(acc[id]||0)+1,acc),Object.create(null));
const cardById=id=>ELITEBORN_CARDS.find(c=>c.id===id);
function persist() {
  if (draft.id) {
    statusMessage = "Changes are ready to sync.";
    return true;
  }
  const saved = safeWrite(localDraft);
  if (!saved) statusMessage = "Could not save on this device. Check your browser storage settings.";
  return saved;
}

function renderIfOpen() {
  if (root.querySelector("#deck-realm")) render();
}

async function refreshCloudDrafts(player = cloudPlayer) {
  if (!player) return;
  try {
    const savedDrafts = await listDrafts();
    if (player !== cloudPlayer) return;
    cloudDrafts = savedDrafts;
  } catch (error) {
    if (player === cloudPlayer) statusMessage = error.message;
  }
  if (player === cloudPlayer) renderIfOpen();
}

async function syncCurrentDraft() {
  const player = cloudPlayer;
  const original = draft;
  const id = original.id ?? (pendingDraftId ??= crypto.randomUUID());
  busy = true;
  renderIfOpen();
  try {
    const synced = await saveDraft({ ...original, id, name: original.name.trim() || "Untitled Deck", revision: original.revision ?? 0 });
    if (cloudPlayer !== player) return;
    cloudEdits.set(id, synced);
    draft = synced;
    statusMessage = "Draft synced to your REALMS account.";
    await refreshCloudDrafts(player);
  } catch (error) {
    if (cloudPlayer === player) statusMessage = error.message;
  } finally {
    if (cloudPlayer === player) {
      busy = false;
      renderIfOpen();
    }
  }
}

function syncedDraftControls(canSave) {
  if (!cloudPlayer) return "";
  return `<div class="deck-field"><label for="cloud-draft">DRAFTS</label>
    <select id="cloud-draft" ${busy ? "disabled" : ""}><option value="">Draft on this device</option>
      ${cloudDrafts.map(item => `<option value="${item.id}" ${item.id === draft.id ? "selected" : ""}>${escapeHtml(item.name)}</option>`).join("")}
    </select></div>
    <button class="primary-button deck-save" id="deck-sync" type="button" ${canSave && !busy ? "" : "disabled"}>SYNC DRAFT</button>
    ${draft.id ? '<button class="text-button" id="deck-reload" type="button">DISCARD EDITS AND RELOAD</button>' : ""}`;
}
function cardTile(card,count=0){
 const limit = copyLimitFor(card);
 return `<article class="workshop-card"><div class="workshop-card-top"><span>${escapeHtml(card.force||card.type)}</span><small>${card.id}</small></div><h3>${escapeHtml(card.name)}</h3><p>${escapeHtml(card.rules)}</p><div class="workshop-card-foot"><span>COST ${card.cost} · RESOURCE +${card.resource}</span><span>${card.str??"—"} STR / ${card.hp??"—"} HP</span></div><div class="workshop-card-actions"><span>IN DECK: ${count}/${limit}</span><button type="button" data-add-card="${card.id}" ${count >= limit || busy ? "disabled" : ""}>ADD COPY +</button></div></article>`;
}
function renderCardList(){
 const cardCounts=counts();
 const filtered=ELITEBORN_CARDS.filter(card=>{
  const textMatch=!searchQuery||[card.name,card.id,card.force,card.rules].join(" ").toLowerCase().includes(searchQuery.toLowerCase());
  const forceMatch=forceFilter==="ALL"||card.force===forceFilter;
  const typeMatch=typeFilter==="ALL"||card.type===typeFilter;
  return textMatch&&forceMatch&&typeMatch;
 });
 return filtered.length?filtered.map(card=>cardTile(card,cardCounts[card.id]||0)).join(""):
  `<div class="empty-panel"><h2>NO MATCHING CARDS</h2><p>Try another search or filter.</p></div>`;
}
function render(){
 const realm=selectedRealm(),available=realm?.id==="upper-strata";
 const validation = validateDeck({ cards: draft.cards, realm, catalogue: available ? ELITEBORN_CARDS : [] });
 const disabled = busy ? "disabled" : "";
 root.innerHTML=`<div class="lab-head"><div><div class="eyebrow">REALMS / DECK WORKSHOP</div><h1 class="page-title">CRAFT YOUR DECK</h1><p class="page-lead">Choose the Realm your deck belongs to, then build its card list. The Realm is deck configuration—not a card and not a battlefield slot.</p></div><button id="deck-new" class="secondary-button" type="button" ${disabled}>NEW DRAFT</button></div>
 <section class="deck-identity-panel"><div class="deck-field"><label for="deck-name">DECK NAME</label><input id="deck-name" ${disabled} maxlength="48" value="${escapeHtml(draft.name)}" placeholder="Name this deck"></div><div class="deck-field"><label for="deck-realm">CHOOSE YOUR REALM</label><select id="deck-realm" ${disabled}><option value="">Select a Realm…</option>${REALM_CATALOGUE.map(r=>`<option value="${r.id}" ${draft.realm===r.id?"selected":""}>${r.name} · ${r.faction}</option>`).join("")}</select></div><div class="deck-realm-summary">${realm?`<span class="eyebrow">DECK REALM</span><strong>${realm.name}</strong><small>FACTION · ${realm.faction}</small>`:'<span class="eyebrow">DECK REALM</span><strong>NOT SELECTED</strong><small>Choose a Realm.</small>'}</div></section>
 <div class="deck-workshop-grid"><section class="deck-library"><div class="section-head"><div><div class="eyebrow">CARD LIBRARY</div><h2>${realm?escapeHtml(realm.faction.toUpperCase()):"SELECT A REALM FIRST"}</h2></div><span class="state">${available?"ELITEBORN SOURCE CONNECTED":"CATALOGUE PENDING"}</span></div>${!realm?'<div class="empty-panel"><h2>CHOOSE YOUR REALM</h2><p>The card library will load the matching faction catalogue after you select your deck’s Realm.</p></div>':available?`<div class="card-library-filters"><input id="card-search" type="search" placeholder="Search name, text, or card ID" value="${escapeHtml(searchQuery)}" aria-label="Search cards"><select id="force-filter" aria-label="Filter by Force"><option value="ALL">ALL FORCES</option>${["ORDER","CHAOS","LIFE","DEATH"].map(force=>`<option value="${force}" ${forceFilter===force?"selected":""}>${force}</option>`).join("")}</select><select id="type-filter" aria-label="Filter by card type"><option value="ALL">ALL TYPES</option>${["UNIT","FORMATION","APEX"].map(type=>`<option value="${type}" ${typeFilter===type?"selected":""}>${type}</option>`).join("")}</select></div><div class="workshop-card-list">${renderCardList()}</div>`:`<div class="empty-panel"><h2>${escapeHtml(realm.faction.toUpperCase())} CATALOGUE NOT CONNECTED</h2><p>Your Realm choice is saved to this draft. This Realm's card catalogue is awaiting publication.</p></div>`}</section>
 <aside class="deck-list-panel"><div class="eyebrow">CURRENT DECK LIST</div><h2>${escapeHtml(draft.name||"UNTITLED DECK")}</h2><div class="deck-list-realm">${realm?escapeHtml(realm.name):"NO REALM SELECTED"}</div><div class="deck-card-total"><strong>${draft.cards.length}</strong><span>CARDS ADDED</span></div><div class="deck-list-items">${draft.cards.length?draft.cards.map((id,index)=>{const c=cardById(id);return `<div class="deck-list-item"><span>${escapeHtml(c?.name ?? id)}</span><small>${escapeHtml(id)}</small><button type="button" ${disabled} data-remove-index="${index}" aria-label="Remove ${escapeHtml(c?.name ?? id)}">−</button></div>`;}).join(""):'<p class="deck-list-empty">Your deck list is empty. Add cards from the library.</p>'}</div>${draft.id ? "" : '<button class="secondary-button deck-save" id="deck-save" type="button">SAVE ON THIS DEVICE</button>'}${syncedDraftControls(validation.valid)}
 <p class="deck-save-status" role="status">${escapeHtml(statusMessage)}</p>
 <section class="deck-validation" aria-label="Deck validation">
 ${realm && !validation.valid ? `<ul>${validation.errors.map(error => `<li>${escapeHtml(error)}</li>`).join("")}</ul>` : ""}
 <p class="deck-rules-note">Up to four copies per Unit and one per Special or Legendary. Match legality requires a published format.</p>
 </section></aside></div>`;
 root.querySelector("#deck-name").addEventListener("input",e=>{draft.name=e.target.value;persist();root.querySelector(".deck-list-panel h2").textContent=draft.name||"UNTITLED DECK";});
 root.querySelector("#deck-realm").addEventListener("change",e=>{draft.realm=e.target.value;persist();render();});
 const cardGrid=root.querySelector(".workshop-card-list");
 const refreshCardGrid=()=>{if(cardGrid)cardGrid.innerHTML=renderCardList();};
 root.querySelector("#card-search")?.addEventListener("input",e=>{searchQuery=e.target.value;refreshCardGrid();});
 root.querySelector("#force-filter")?.addEventListener("change",e=>{forceFilter=e.target.value;refreshCardGrid();});
 root.querySelector("#type-filter")?.addEventListener("change",e=>{typeFilter=e.target.value;refreshCardGrid();});
 cardGrid?.addEventListener("click", e => {
   const button = e.target.closest("[data-add-card]");
   if (!button || busy || button.disabled) return;
   draft.cards.push(button.dataset.addCard);
   persist();
   render();
 });
 root.querySelector("#deck-new").addEventListener("click", () => {
   localDraft = {name:"New Deck",realm:"",cards:[]};
   pendingDraftId = null;
   draft = localDraft;
   statusMessage = "New local draft created.";
   persist();
   render();
 });
 root.querySelector("#deck-save")?.addEventListener("click", () => {
   statusMessage = persist() ? "Draft saved on this device." : "Local save failed.";
   render();
 });
 root.querySelector("#deck-sync")?.addEventListener("click", syncCurrentDraft);
 root.querySelector("#cloud-draft")?.addEventListener("change", event => {
   const id = event.target.value;
   const savedDraft = cloudDrafts.find(item => item.id === id);
   if (savedDraft && !cloudEdits.has(id)) cloudEdits.set(id, structuredClone(savedDraft));
   draft = cloudEdits.get(id) ?? localDraft;
   statusMessage = id ? "Synced draft selected." : "Draft on this device selected.";
   render();
 });
 root.querySelector("#deck-reload")?.addEventListener("click", async () => {
   if (busy) return;
   const player = cloudPlayer;
   const id = draft.id;
   busy = true;
   render();
   try {
     const savedDrafts = await listDrafts();
     if (player !== cloudPlayer) return;
     cloudDrafts = savedDrafts;
     const latest = cloudDrafts.find(item => item.id === id);
     if (latest) {
       draft = structuredClone(latest);
       cloudEdits.set(id, draft);
       statusMessage = "Loaded the latest synced draft.";
     }
   } catch (error) {
     if (player === cloudPlayer) statusMessage = error.message;
   } finally {
     if (player === cloudPlayer) {
       busy = false;
       renderIfOpen();
     }
   }
 });
 root.querySelectorAll("[data-remove-index]").forEach(button => button.addEventListener("click", () => {
   draft.cards.splice(Number(button.dataset.removeIndex), 1);
   persist();
   render();
 }));
}
export function getActiveDeck(){const realm=selectedRealm();return realm?{name:draft.name||"Untitled Deck",realm:{id:realm.id,name:realm.name,faction:realm.faction},cards:[...draft.cards]}:null;}
export function setDeckPlayer(player) {
  if (player === cloudPlayer) return;
  cloudPlayer = player;
  cloudDrafts = [];
  cloudEdits = new Map();
  pendingDraftId = null;
  draft = localDraft;
  busy = false;
  statusMessage = "The local draft stays on this device.";
  void refreshCloudDrafts();
}
export function renderDeckWorkshop(){render();}
