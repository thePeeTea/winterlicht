// Memory: Jedes Foto liegt zweimal verdeckt auf dem Tisch.
// Zwei Karten antippen deckt sie auf, ein Paar bleibt offen liegen.
// Der Stand wird gespeichert, damit nach dem Schließen nichts verloren geht.
(function () {
  "use strict";

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
  }

  function paragraphs(text) {
    return (text || "").split(/\n\s*\n/).filter((para) => para.trim()).map((para) => {
      const p = document.createElement("p");
      para.trim().split("\n").forEach((line, i) => {
        if (i) p.append(document.createElement("br"));
        p.append(line);
      });
      return p;
    });
  }

  function shuffled(items) {
    const list = [...items];
    for (let i = list.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [list[i], list[j]] = [list[j], list[i]];
    }
    return list;
  }

  function load(key) {
    try { return JSON.parse(localStorage.getItem(key)); } catch { return null; }
  }

  function save(key, state) {
    try { localStorage.setItem(key, JSON.stringify(state)); } catch { /* privates Fenster */ }
  }

  function render(memory, storeKey) {
    const wrap = el("section", "memory");
    if (memory.title) wrap.append(el("h2", "", memory.title));
    wrap.append(...paragraphs(memory.intro));

    const pairs = memory.cards.length;
    const count = pairs * 2;
    const board = el("div", "memory-board");
    board.style.setProperty("--cols", count <= 12 ? 3 : 4);
    const status = el("p", "memory-status");
    const again = el("button", "memory-again", "↻ Nochmal");
    again.type = "button";
    const tools = el("div", "memory-tools");
    tools.append(status, again);
    const done = el("div", "memory-done");
    done.hidden = true;
    wrap.append(board, tools, done);

    // deck[slot] = Nummer des Fotos auf dieser Karte, found = gefundene Fotos
    let deck, found, moves, open, busy;
    const cards = [];

    function start(saved) {
      const valid = saved && Array.isArray(saved.deck) && saved.deck.length === count &&
        [...saved.deck].sort((a, b) => a - b).every((v, i) => v === Math.floor(i / 2));
      deck = valid ? saved.deck : shuffled([...Array(count).keys()].map((i) => Math.floor(i / 2)));
      found = new Set(valid && Array.isArray(saved.found) ? saved.found : []);
      moves = valid ? saved.moves || 0 : 0;
      open = [];
      busy = false;
      done.hidden = true;
      done.replaceChildren();
      board.classList.remove("solved");
      again.hidden = true;

      board.replaceChildren();
      cards.length = 0;
      deck.forEach((photo, slot) => {
        const card = el("button", "memory-card");
        card.type = "button";
        card.setAttribute("aria-label", `Karte ${slot + 1}`);
        const inner = el("span", "memory-inner");
        const back = el("span", "memory-back");
        const front = el("span", "memory-front");
        front.style.backgroundImage = `url("${memory.cards[photo]}")`;
        inner.append(back, front);
        card.append(inner);
        card.addEventListener("click", () => flip(slot));
        if (found.has(photo)) card.classList.add("flipped", "found");
        cards.push(card);
        board.append(card);
      });
      update();
      if (found.size === pairs) win(false);
    }

    function update() {
      status.textContent = found.size === pairs
        ? `Alle ${pairs} Paare in ${moves} Zügen 🎉`
        : `${found.size} von ${pairs} Paaren · ${moves} Züge`;
    }

    function flip(slot) {
      const card = cards[slot];
      if (busy || card.classList.contains("flipped")) return;
      card.classList.add("flipped");
      open.push(slot);
      if (open.length < 2) return;

      moves++;
      const [a, b] = open;
      open = [];
      if (deck[a] === deck[b]) {
        found.add(deck[a]);
        setTimeout(() => {
          cards[a].classList.add("found");
          cards[b].classList.add("found");
        }, 350);
        save(storeKey, { deck, found: [...found], moves });
        update();
        if (found.size === pairs) setTimeout(() => win(true), 700);
      } else {
        busy = true;
        save(storeKey, { deck, found: [...found], moves });
        update();
        setTimeout(() => {
          cards[a].classList.remove("flipped");
          cards[b].classList.remove("flipped");
          busy = false;
        }, 1000);
      }
    }

    function win(fresh) {
      board.classList.add("solved");
      again.hidden = false;
      if (memory.solved) {
        done.replaceChildren(...paragraphs(memory.solved));
        done.hidden = false;
        if (fresh) setTimeout(() => done.scrollIntoView({ behavior: "smooth", block: "nearest" }), 400);
      }
    }

    again.addEventListener("click", () => {
      save(storeKey, null);
      start(null);
    });

    start(load(storeKey));
    return wrap;
  }

  window.Memory = { render };
})();
