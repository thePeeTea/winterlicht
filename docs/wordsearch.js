// Wortsuchrätsel: Die Wörter verstecken sich waagerecht, senkrecht oder schräg im Gitter.
// Vom ersten bis zum letzten Buchstaben ziehen (oder beide nacheinander antippen).
// Das Gitter entsteht immer gleich aus den Wörtern, gefundene Wörter werden gespeichert.
(function () {
  "use strict";

  const COLORS = ["#e8b04b", "#7fc8a9", "#f29e9e", "#9fb8f2", "#d7a6e8", "#f5c26b", "#8fd6d6", "#f4a582", "#b5d99c", "#f7b2d0", "#c9b38f", "#a8d8f0", "#e6c3a1", "#c3e6a1"];
  const FILL = "ABCDEFGHIJKLMNOPRSTUWZÄÖÜEEENNIIRRSSTTAA";
  // waagerecht, senkrecht, schräg nach unten und schräg nach oben
  const DIRS = [[1, 0], [0, 1], [1, 1], [1, -1]];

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

  function load(key) {
    try { return JSON.parse(localStorage.getItem(key)); } catch { return null; }
  }

  function save(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* privates Fenster */ }
  }

  function random(seedText) {
    let seed = 2166136261;
    for (const ch of seedText) seed = Math.imul(seed ^ ch.charCodeAt(0), 16777619) >>> 0;
    return () => {
      seed = (seed + 0x6d2b79f5) >>> 0;
      let t = seed;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // Legt alle Wörter ins Gitter. Längste zuerst, bei Misserfolg neuer Versuch.
  function build(words, size) {
    const rand = random(words.join("|") + size);
    for (let attempt = 0; attempt < 200; attempt++) {
      const grid = Array.from({ length: size }, () => Array(size).fill(""));
      const placed = {};
      const order = [...words].sort((a, b) => b.length - a.length);
      const used = DIRS.map(() => 0);
      let ok = true;
      for (const word of order) {
        let done = false;
        // Richtungen gleichmäßig verteilen: die bisher seltenste zuerst probieren
        const prefer = DIRS.map((_, i) => i).sort((a, b) => used[a] - used[b] || rand() - 0.5);
        for (let tries = 0; tries < 400 && !done; tries++) {
          const dir = tries < 300 ? prefer[Math.floor(tries / 100)] : Math.floor(rand() * DIRS.length);
          const [dx, dy] = DIRS[dir];
          const x = Math.floor(rand() * size), y = Math.floor(rand() * size);
          const ex = x + dx * (word.length - 1), ey = y + dy * (word.length - 1);
          if (ex < 0 || ex >= size || ey < 0 || ey >= size) continue;
          let fits = true;
          for (let i = 0; i < word.length; i++) {
            const c = grid[y + dy * i][x + dx * i];
            if (c && c !== word[i]) { fits = false; break; }
          }
          if (!fits) continue;
          for (let i = 0; i < word.length; i++) grid[y + dy * i][x + dx * i] = word[i];
          placed[word] = { x, y, dx, dy };
          used[dir]++;
          done = true;
        }
        if (!done) { ok = false; break; }
      }
      if (!ok) continue;
      for (const row of grid) {
        for (let i = 0; i < size; i++) if (!row[i]) row[i] = FILL[Math.floor(rand() * FILL.length)];
      }
      return { grid, placed };
    }
    return null;
  }

  function render(puzzle, storeKey) {
    const words = puzzle.words;
    const longest = Math.max(...words.map((w) => w.length));
    let size = Math.max(9, longest + 1), layout = null;
    while (!layout && size <= 14) layout = build(words, size++);
    size--;

    const wrap = el("section", "ws");
    if (puzzle.title) wrap.append(el("h2", "", puzzle.title));
    wrap.append(...paragraphs(puzzle.intro));

    const board = el("div", "ws-board");
    board.style.setProperty("--size", size);
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("class", "ws-marks");
    svg.setAttribute("viewBox", `0 0 ${size} ${size}`);
    const cells = [];
    layout.grid.forEach((row, y) => row.forEach((letter, x) => {
      const cell = el("span", "ws-cell", letter);
      cell.dataset.x = x;
      cell.dataset.y = y;
      cells.push(cell);
    }));
    board.append(svg, ...cells);

    // Die Wörter sind verdeckt. Antippen zeigt erst den Hinweis, dann das Wort.
    const hints = puzzle.hints || [];
    const list = el("ul", "ws-words hidden-words");
    const chips = {};
    const saved = load(storeKey) || {};
    const found = new Set((Array.isArray(saved) ? saved : saved.found || []).filter((w) => layout.placed[w]));
    const level = Object.assign({}, saved.level || {});

    function store() {
      save(storeKey, { found: [...found], level });
    }

    function label(word) {
      const i = words.indexOf(word), chip = chips[word];
      const step = found.has(word) ? 2 : level[word] || 0;
      chip.classList.toggle("hint", step === 1);
      chip.classList.toggle("open", step === 2);
      const button = chip.firstChild;
      if (step === 2) {
        button.textContent = puzzle.labels[i];
        button.disabled = true;
      } else if (step === 1) {
        button.replaceChildren(el("span", "ws-bulb", "💡"), hints[i] || `${word.length} Buchstaben`);
        button.append(el("span", "ws-more", "Wort zeigen"));
      } else {
        button.replaceChildren(el("span", "ws-num", String(i + 1)), "?".repeat(word.length).split("").join(" "));
      }
    }

    words.forEach((word, i) => {
      const chip = el("li");
      const button = el("button", "ws-chip");
      button.type = "button";
      button.setAttribute("aria-label", `Hinweis zu Wort ${i + 1}`);
      button.addEventListener("click", () => {
        if (found.has(word)) return;
        // ohne Hinweistext gleich das Wort zeigen
        level[word] = Math.min(2, (level[word] || 0) + (hints[i] ? 1 : 2));
        store();
        label(word);
      });
      chip.append(button);
      chips[word] = chip;
      list.append(chip);
    });
    const status = el("p", "ws-status");
    const help = el("p", "ws-help", "Kommst du nicht weiter? Tipp auf ein Wort: Beim ersten Mal gibt's einen Hinweis, beim zweiten Mal das Wort.");
    const done = el("div", "ws-done");
    done.hidden = true;
    wrap.append(board, status, list, help, done);
    words.forEach(label);

    function bar(from, to, color, cls) {
      const line = document.createElementNS("http://www.w3.org/2000/svg", "line");
      line.setAttribute("x1", from.x + 0.5);
      line.setAttribute("y1", from.y + 0.5);
      line.setAttribute("x2", to.x + 0.5);
      line.setAttribute("y2", to.y + 0.5);
      line.setAttribute("class", cls);
      if (color) line.style.stroke = color;
      svg.append(line);
      return line;
    }

    function mark(word, fresh) {
      const p = layout.placed[word];
      const end = { x: p.x + p.dx * (word.length - 1), y: p.y + p.dy * (word.length - 1) };
      const color = COLORS[words.indexOf(word) % COLORS.length];
      const line = bar(p, end, color, fresh ? "ws-found pop" : "ws-found");
      chips[word].classList.add("found");
      chips[word].style.setProperty("--chip", color);
      label(word);
      return line;
    }

    function update() {
      status.textContent = found.size === words.length
        ? `Alle ${words.length} Wörter gefunden! 🎉`
        : `${found.size} von ${words.length} Wörtern gefunden`;
    }

    function win(fresh) {
      board.classList.add("solved");
      help.hidden = true;
      if (puzzle.solved) {
        done.replaceChildren(...paragraphs(puzzle.solved));
        done.hidden = false;
        if (fresh) setTimeout(() => done.scrollIntoView({ behavior: "smooth", block: "nearest" }), 500);
      }
    }

    found.forEach((w) => mark(w, false));
    update();
    if (found.size === words.length) win(false);

    // Auswahl: ziehen oder zwei Buchstaben antippen
    let start = null, current = null, preview = null, dragged = false, pressing = false;

    function cellAt(e) {
      const box = board.getBoundingClientRect();
      const x = Math.floor(((e.clientX - box.left) / box.width) * size);
      const y = Math.floor(((e.clientY - box.top) / box.height) * size);
      if (x < 0 || y < 0 || x >= size || y >= size) return null;
      return { x, y };
    }

    // rastet auf eine der 8 Richtungen ein
    function snap(a, b) {
      let dx = b.x - a.x, dy = b.y - a.y;
      const len = Math.max(Math.abs(dx), Math.abs(dy));
      if (!len) return { x: a.x, y: a.y };
      const angle = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4);
      dx = Math.round(Math.cos(angle));
      dy = Math.round(Math.sin(angle));
      let n = len;
      while (n > 0 && (a.x + dx * n < 0 || a.x + dx * n >= size || a.y + dy * n < 0 || a.y + dy * n >= size)) n--;
      return { x: a.x + dx * n, y: a.y + dy * n };
    }

    function highlight(a, b) {
      if (preview) preview.remove();
      preview = bar(a, b, null, "ws-select");
      cells.forEach((c) => c.classList.remove("start"));
    }

    function clear() {
      if (preview) preview.remove();
      preview = null;
      start = current = null;
      cells.forEach((c) => c.classList.remove("start"));
    }

    function check(a, b) {
      const dx = Math.sign(b.x - a.x), dy = Math.sign(b.y - a.y);
      const len = Math.max(Math.abs(b.x - a.x), Math.abs(b.y - a.y)) + 1;
      let text = "";
      for (let i = 0; i < len; i++) text += layout.grid[a.y + dy * i][a.x + dx * i];
      const reversed = [...text].reverse().join("");
      const word = words.find((w) => !found.has(w) && (w === text || w === reversed));
      if (word) {
        found.add(word);
        store();
        mark(word, true);
        update();
        try { if (navigator.vibrate) navigator.vibrate(20); } catch { /* egal */ }
        if (found.size === words.length) setTimeout(() => win(true), 600);
      } else if (len > 1 && preview) {
        const miss = preview;
        preview = null;
        miss.classList.add("miss");
        setTimeout(() => miss.remove(), 350);
      }
    }

    board.addEventListener("pointerdown", (e) => {
      if (found.size === words.length) return;
      const c = cellAt(e);
      if (!c) return;
      try { board.setPointerCapture(e.pointerId); } catch { /* egal */ }
      pressing = true;
      dragged = false;
      if (start && !(start.x === c.x && start.y === c.y)) {
        // zweiter Tipp: Ende der Auswahl
        const end = snap(start, c);
        highlight(start, end);
        check(start, end);
        clear();
        start = null;
        return;
      }
      start = c;
      current = c;
      highlight(c, c);
      cells[c.y * size + c.x].classList.add("start");
    });
    board.addEventListener("pointermove", (e) => {
      if (!start || !pressing) return;
      const c = cellAt(e);
      if (!c) return;
      const end = snap(start, c);
      if (current && end.x === current.x && end.y === current.y) return;
      current = end;
      dragged = !(end.x === start.x && end.y === start.y);
      highlight(start, end);
    });
    board.addEventListener("pointerup", () => {
      pressing = false;
      if (!start) return;
      if (dragged && current) {
        check(start, current);
        clear();
      }
      // ohne Ziehen bleibt der Anfang markiert, der nächste Tipp setzt das Ende
    });
    board.addEventListener("pointercancel", () => { pressing = false; clear(); });

    return wrap;
  }

  window.WordSearch = { render };
})();
