import { getCard } from "./eliteborn-catalogue.mjs";
import { exitQueue, getMatch, getQueue, joinQueue, sendAction } from "../services/realms-api.mjs";

const html = text => String(text).replace(/[&<>"']/g, char => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
})[char]);

function board(side, own, selection) {
  const slots = Array.from({ length: 6 }, (_, index) => {
    const unit = side.board[index];
    if (!unit) return '<div class="mat-slot empty"><small>OPEN SLOT</small></div>';
    const selected = selection.units.includes(unit.entityId) || selection.attacker === unit.entityId;
    return `<button class="board-unit ${selected ? "chosen" : ""}" data-${own ? "ally" : "enemy"}="${unit.entityId}"
      aria-pressed="${selected}"><strong>${html(unit.name)}</strong><span>${html(unit.force || "Formation")}</span>
      <b>${unit.str} / ${unit.hp}</b><small>${unit.attacked ? "ACTED" : "READY"}</small></button>`;
  }).join("");
  return `<section class="mat-side ${own ? "mat-you" : "mat-bot"}" aria-label="${own ? "Your" : "Opponent"} battlefield">
    <div class="mat-side-head"><div><span class="eyebrow">${own ? "YOU" : "OPPONENT"}</span>
      <strong>${side.health} <small>HP</small></strong></div>
      <span class="mat-side-caption">${side.resource} RESOURCES · ${side.deckCount} IN DECK · ${side.handCount} IN HAND</span></div>
    <div class="mat-slots">${slots}</div>
  </section>`;
}

function hand(cards, selected) {
  return cards.map((id, index) => {
    const card = getCard(id);
    return `<button class="hand-card ${index === selected ? "active" : ""}" data-hand="${index}" aria-pressed="${index === selected}">
      <article class="tcg-card small"><div class="tcg-meta"><span>+${card.resource} RES</span><span>COST ${card.cost}</span></div>
      <h3>${html(card.name)}</h3><div class="tcg-type">${html(card.force || card.requires.join(" / "))}</div>
      <p>${html(card.rules)}</p><div class="tcg-stats">${card.str ?? "—"} STR · ${card.hp ?? "—"} HP</div></article>
    </button>`;
  }).join("");
}

export function mountOnlineFormation(root) {
  let active = true;
  let timer;
  let queued = false;
  let loaded = false;
  let busy = false;
  let polling = false;
  let operation = 0;
  let match = null;
  let message = "";
  let retry = null;
  const selection = { hand: null, units: [], attacker: null };

  function resetSelection() {
    selection.hand = null;
    selection.units = [];
    selection.attacker = null;
  }

  function setMatch(next) {
    if (match?.revision !== next?.revision || match?.id !== next?.id) resetSelection();
    match = next;
  }

  function render() {
    if (!active) return;
    const focused = root.contains(document.activeElement) ? document.activeElement : null;
    const focusAttribute = focused && ["action", "ally", "enemy", "hand"].find(name => focused.dataset[name] !== undefined);
    const disabled = busy || retry ? "disabled" : "";
    const status = `<p role="status" class="lab-message">${html(message)}</p>`;
    const controls = match?.result ? `<div class="control-row"><button class="primary-button" data-action="again">BACK TO QUEUE</button>
      <a class="secondary-button" href="#profile">MATCH HISTORY</a></div>` : "";
    if (!match) {
      root.innerHTML = `<h1 class="page-title">ONLINE FORMATION LAB</h1>
        <p class="page-lead">Play a two-player Formation test with preset Eliteborn decks. Printed card effects and Realm stages are pending.</p>
        <section class="notice">${!loaded ? "Checking for an active match…" : queued
          ? 'Waiting for another player. <button class="secondary-button" data-action="leave">LEAVE QUEUE</button>'
          : '<button class="primary-button" data-action="join">JOIN QUEUE</button>'}</section>${status}`;
    } else {
      const selectedCard = getCard(match.you.hand[selection.hand]);
      const yourAction = match.yourTurn && !match.result && !busy && !retry;
      const turnLabel = match.result ? (match.result === "win" ? "VICTORY" : "DEFEAT") : (match.yourTurn ? "YOUR TURN" : "OPPONENT’S TURN");
      root.innerHTML = `<h1 class="page-title">ONLINE FORMATION LAB</h1>
        <p class="page-lead">Upper Strata · Turn ${match.turn} · ${turnLabel}</p>
        <div class="battle-mat">${board(match.opponent, false, selection)}${board(match.you, true, selection)}</div>
        ${match.result ? controls : `<div class="control-row">
          <button class="secondary-button" data-action="deploy" ${yourAction && selectedCard?.type === "UNIT" ? "" : "disabled"}>DEPLOY UNIT</button>
          <button class="secondary-button" data-action="form" ${yourAction && selectedCard && selectedCard.type !== "UNIT" ? "" : "disabled"}>FORM SELECTED UNITS</button>
          <button class="secondary-button" data-action="direct" ${yourAction && selection.attacker ? "" : "disabled"}>ATTACK PLAYER</button>
          <button class="primary-button" data-action="turn" ${yourAction ? "" : "disabled"}>END TURN</button></div>
          <button class="text-button" data-action="concede" ${disabled}>CONCEDE</button>
          ${retry ? '<button class="secondary-button" data-action="retry">RETRY ACTION</button>' : ""}`}
        <div class="hand-row">${hand(match.you.hand, selection.hand)}</div>
        <details class="lab-log"><summary>MATCH LOG</summary>${match.log.map(item => `<p>${html(item.message)}</p>`).join("")}</details>
        ${status}`;
    }
    if (focusAttribute) {
      const sameControl = [...root.querySelectorAll("[data-" + focusAttribute + "]")]
        .find(control => control.dataset[focusAttribute] === focused.dataset[focusAttribute]);
      sameControl?.focus({ preventScroll: true });
    }
  }

  async function poll() {
    if (!active || busy || polling) return;
    if (loaded && match?.result) return;
    polling = true;
    const revision = operation;
    try {
      if (match) {
        const next = await getMatch(match.id);
        if (!active || busy || revision !== operation) return;
        if (match.revision < next.revision) {
          if (!retry) message = "";
          setMatch(next);
          render();
        }
      } else {
        const next = await getQueue();
        if (!active || busy || revision !== operation) return;
        if (!loaded || queued !== next.queued || next.match) {
          queued = next.queued;
          setMatch(next.match);
          loaded = true;
          message = "";
          render();
        }
      }
    } catch (error) {
      if (active && !busy && message !== error.message) {
        message = error.message;
        render();
      }
    } finally {
      polling = false;
    }
  }

  async function queueOperation(run) {
    if (busy) return;
    busy = true;
    operation++;
    try {
      const next = await run();
      queued = next.queued;
      setMatch(next.match);
      message = "";
    } catch (error) {
      message = error.message;
    } finally {
      busy = false;
      render();
    }
  }

  async function command(input) {
    if (busy || !match) return;
    const action = retry || { ...input, id: crypto.randomUUID(), revision: match.revision };
    busy = true;
    operation++;
    try {
      setMatch(await sendAction(match.id, action));
      retry = null;
      message = "";
    } catch (error) {
      retry = error.data ? null : action;
      if (error.data?.match) setMatch(error.data.match);
      message = retry ? "The connection dropped. Retry this action." : error.message;
    } finally {
      busy = false;
      render();
    }
  }

  function onClick(event) {
    const button = event.target.closest("button");
    if (!button || button.disabled || busy) return;
    const { action, hand, ally, enemy } = button.dataset;
    if (action === "join") return void queueOperation(joinQueue);
    if (action === "leave") return void queueOperation(exitQueue);
    if (action === "again") { setMatch(null); return render(); }
    if (!match || match.result) return;
    if (action === "concede") {
      if (window.confirm("Concede this match?")) void command({ type: "concede" });
      return;
    }
    if (action === "retry") return void command();
    if (!match.yourTurn || retry) return;

    const card = getCard(match.you.hand[selection.hand]);
    if (action === "deploy" && card) return void command({ type: "play", card: card.id });
    if (action === "form" && card) return void command({ type: "form", card: card.id, units: selection.units });
    if (action === "direct" && selection.attacker) return void command({ type: "attack", attacker: selection.attacker, target: null });
    if (action === "turn") return void command({ type: "endTurn" });
    if (enemy && selection.attacker) return void command({ type: "attack", attacker: selection.attacker, target: enemy });

    if (hand !== undefined) {
      resetSelection();
      selection.hand = Number(hand);
    } else if (ally && card && card.type !== "UNIT") {
      selection.units = selection.units.includes(ally) ? selection.units.filter(id => id !== ally) : [...selection.units, ally];
    } else if (ally) {
      const unit = match.you.board.find(item => item.entityId === ally);
      if (!unit.attacked) selection.attacker = selection.attacker === ally ? null : ally;
    }
    render();
  }

  root.addEventListener("click", onClick);
  render();
  void poll();
  timer = setInterval(() => { if (!document.hidden) void poll(); }, 1800);
  return () => {
    active = false;
    clearInterval(timer);
    root.removeEventListener("click", onClick);
  };
}
