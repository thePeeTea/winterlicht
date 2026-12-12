// Tausch-Puzzle: Das Foto wird in Kacheln zerschnitten und gemischt.
// Zwei Kacheln antippen (oder eine auf die andere ziehen) tauscht sie.
// Kacheln an der richtigen Stelle rasten ein und bewegen sich nicht mehr.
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

  // Mischen, bis keine Kachel mehr an ihrem Platz liegt.
  function shuffled(count) {
    const order = [...Array(count).keys()];
    do {
      for (let i = count - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [order[i], order[j]] = [order[j], order[i]];
      }
    } while (order.some((piece, slot) => piece === slot));
    return order;
  }

  function load(key) {
    try { return JSON.parse(localStorage.getItem(key)); } catch { return null; }
  }

  function save(key, state) {
    try { localStorage.setItem(key, JSON.stringify(state)); } catch { /* privates Fenster */ }
  }

  function render(puzzle, storeKey) {
    const wrap = el("section", "puzzle");
    if (puzzle.title) wrap.append(el("h2", "", puzzle.title));
    wrap.append(...paragraphs(puzzle.intro));

    const board = el("div", "puzzle-board");
    const status = el("p", "puzzle-status", "Foto wird zerschnitten …");
    const tools = el("div", "puzzle-tools");
    const peek = el("button", "puzzle-peek", "👀 Vorlage");
    peek.type = "button";
    tools.append(status, peek);
    const done = el("div", "puzzle-done");
    done.hidden = true;
    wrap.append(board, tools, done);

    const img = new Image();
    img.onload = () => setup(img.naturalWidth / img.naturalHeight);
    img.src = puzzle.image;

    function setup(aspect) {
      const cols = aspect >= 1.15 ? 5 : 4;
      const rows = Math.min(6, Math.max(3, Math.round(cols / aspect)));
      const count = cols * rows;
      board.style.setProperty("--cols", cols);
      board.style.aspectRatio = String(aspect);
      board.style.setProperty("--photo", `url("${puzzle.image}")`);

      // order[slot] = Kachel, die gerade an dieser Stelle liegt
      const saved = load(storeKey);
      const valid = saved && Array.isArray(saved.order) && saved.order.length === count &&
        [...saved.order].sort((a, b) => a - b).every((piece, i) => piece === i);
      const order = valid ? saved.order : shuffled(count);
      const tiles = [...Array(count).keys()].map((piece) => {
        const tile = el("div", "puzzle-tile");
        const x = piece % cols, y = Math.floor(piece / cols);
        tile.style.backgroundSize = `${cols * 100}% ${rows * 100}%`;
        tile.style.backgroundPosition = `${cols > 1 ? (x / (cols - 1)) * 100 : 0}% ${rows > 1 ? (y / (rows - 1)) * 100 : 0}%`;
        tile.dataset.piece = piece;
        return tile;
      });
      let moves = valid ? saved.moves || 0 : 0, selected = null, dragging = null, solved = false;

      function layout() {
        order.forEach((piece, slot) => {
          tiles[piece].style.order = slot;
          tiles[piece].classList.toggle("locked", piece === slot);
        });
        const right = order.filter((piece, slot) => piece === slot).length;
        status.textContent = solved ? `Geschafft in ${moves} Zügen 🎉` : `${right} von ${count} Teilen sitzen`;
      }

      function select(tile) {
        if (selected) selected.classList.remove("selected");
        selected = tile;
        if (tile) tile.classList.add("selected");
      }

      // Tauscht zwei Kacheln mit einer kleinen Flug-Animation (FLIP).
      function swap(a, b) {
        const slotA = order.indexOf(+a.dataset.piece), slotB = order.indexOf(+b.dataset.piece);
        const before = new Map([a, b].map((t) => [t, t.getBoundingClientRect()]));
        [order[slotA], order[slotB]] = [order[slotB], order[slotA]];
        moves++;
        save(storeKey, { order, moves });
        layout();
        for (const [tile, from] of before) {
          const to = tile.getBoundingClientRect();
          tile.animate([
            { transform: `translate(${from.left - to.left}px, ${from.top - to.top}px)`, zIndex: 2 },
            { transform: "none", zIndex: 2 },
          ], { duration: 260, easing: "cubic-bezier(.2,.8,.3,1)" });
        }
        if (order.every((piece, slot) => piece === slot)) win();
      }

      function win() {
        solved = true;
        select(null);
        layout();
        peek.hidden = true;
        setTimeout(() => {
          board.classList.add("solved");
          if (puzzle.solved) {
            done.append(...paragraphs(puzzle.solved));
            done.hidden = false;
            setTimeout(() => done.scrollIntoView({ behavior: "smooth", block: "nearest" }), 500);
          }
        }, 300);
      }

      const tileAt = (e) => {
        const hit = document.elementFromPoint(e.clientX, e.clientY);
        return hit && hit.classList.contains("puzzle-tile") ? hit : null;
      };

      board.addEventListener("pointerdown", (e) => {
        const tile = e.target.closest(".puzzle-tile");
        if (solved || !tile || tile.classList.contains("locked")) return;
        if (selected && selected !== tile) {
          const other = selected;
          select(null);
          swap(other, tile);
          return;
        }
        select(tile);
        dragging = tile;
      });
      board.addEventListener("pointerup", (e) => {
        const from = dragging;
        dragging = null;
        if (!from || solved) return;
        const target = tileAt(e);
        if (target && target !== from && !target.classList.contains("locked")) {
          select(null);
          swap(from, target);
        }
      });
      board.addEventListener("pointercancel", () => { dragging = null; });

      const showPeek = (on) => board.classList.toggle("peek", on);
      peek.addEventListener("pointerdown", () => showPeek(true));
      for (const type of ["pointerup", "pointerleave", "pointercancel"]) {
        peek.addEventListener(type, () => showPeek(false));
      }

      board.append(...tiles);
      layout();
      if (order.every((piece, slot) => piece === slot)) win();
    }

    return wrap;
  }

  window.Puzzle = { render };
})();
