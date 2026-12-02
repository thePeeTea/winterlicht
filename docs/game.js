// Winter-Verfolgungsspiel: eine Spielerin sammelt Plätzchen, ein Geist ist hinter ihr her.
// Alles Inhaltliche kommt zur Laufzeit aus dem game-Objekt (siehe Labyrinth.start).
(function () {
  "use strict";

  const SPEED = 4.6; // Kacheln pro Sekunde
  const FRIGHT_TIME = 6;
  const INVULN_TIME = 1.5;
  const SPOOK_COOLDOWN = 4;
  let held = null; // Richtung, solange das Steuerkreuz gedrückt ist
  const touchPad = matchMedia("(pointer: coarse)").matches;
  const SNIFF_TIME = 2.5; // so oft wittert der Geist ihren Ort, auch ohne Sicht
  const CATCH_UP = 10;    // ab dieser Wegdistanz schwebt er schneller
  const REACT_TIME = 0.35; // Reaktionsverzögerung des Geists
  const SIGHT = 14; // Sichtweite in Kacheln
  const NEAR_PATH = 6; // so nah bemerkt er sie auch ohne Sichtlinie
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const UP = [0, -1], DOWN = [0, 1], LEFT = [-1, 0], RIGHT = [1, 0];
  const DIRS = [UP, LEFT, DOWN, RIGHT];
  const WALKABLE = ".-,_=oEPZ";
  const reduced = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  let signEl, dlg, hud, stage, canvas, ctx, overlay, banner, toast, heartsEl, placeEl, scoreEl, cookieEl;
  let g = null; // aktueller Spielstand
  let W = 0, H = 0, dpr = 1, ts = 40, vig = null;
  let raf = 0, last = 0, bannerTimer = 0, toastTimer = 0;
  let swipe = null;

  // ---------- Hilfsfunktionen ----------
  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  const rnd = (x, y, k) => {
    let h = (Math.imul(x + 1, 73856093) ^ Math.imul(y + 1, 19349663) ^ Math.imul(k + 7, 83492791)) >>> 0;
    h = Math.imul(h ^ (h >>> 15), 2246822519) >>> 0;
    return (h >>> 0) / 4294967296;
  };
  const same = (a, b) => a && b && a[0] === b[0] && a[1] === b[1];
  const opposite = (d) => [-d[0], -d[1]];
  const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
  const pos = (e) => [e.cx + (e.dir ? e.dir[0] * e.p : 0), e.cy + (e.dir ? e.dir[1] * e.p : 0)];

  function loadImage(src) {
    if (!src) return null;
    const img = new Image();
    img.src = src;
    return img;
  }
  const ready = (img) => img && img.complete && img.naturalWidth > 0;

  // ---------- Karte ----------
  function charAt(x, y) {
    if (y < 0 || y >= g.rows || x < 0 || x >= g.cols) return "T";
    return g.grid[y][x];
  }
  const walk = (x, y) => WALKABLE.includes(charAt(x, y));
  const isForest = (c) => c === "," || c === "_";

  function parseGame(game) {
    const rows = game.map.length;
    const cols = Math.max(...game.map.map((r) => r.length));
    const grid = game.map.map((r) => r.padEnd(cols, "T").split(""));
    const s = { rows, cols, grid, total: 0, eaten: 0, start: [1, rows - 2], ghostStart: null };
    grid.forEach((row, y) => row.forEach((c, x) => {
      if (c === "." || c === ",") s.total++;
      if (c === "E") s.start = [x, y];
      if (c === "P") s.ghostStart = [x, y];
    }));
    const rowsDesc = Object.keys(game.labels || {}).map(Number).filter((n) => n >= 0 && n < rows).sort((a, b) => b - a);
    s.labelRows = rowsDesc;
    return s;
  }

  function firstWalkable(y) {
    for (let x = 0; x < g.cols; x++) if (walk(x, y)) return [x, y];
    return null;
  }

  // ---------- Spielstand ----------
  function newGame(game) {
    const s = parseGame(game);
    Object.assign(s, {
      game,
      pn: game.playerName || "Du",
      gn: game.ghostName || "Der Geist",
      imgPlayer: loadImage(game.player),
      imgGhost: loadImage(game.ghost),
      state: "intro",
      lives: 3, score: 0, time: 0, t: 0,
      camX: null, camY: null, look: [0, 0], hist: [], fields: new Map(), cpTile: s.start, labelRow: null, labelName: "",
      spookCd: SPOOK_COOLDOWN, caughtTimer: 0,
      puffs: [], confetti: [], flakes: [],
    });
    s.player = { cx: s.start[0], cy: s.start[1], p: 0, dir: null, next: null, nextAge: 0, inv: 0 };
    const gs = s.ghostStart || s.start;
    s.ghost = { cx: gs[0], cy: gs[1], p: 0, dir: null, fright: 0, fade: 1, skip: false, target: null, arrived: false, sees: false, saw: false, pdist: 999, bubble: null, bubbleT: 0 };
    for (let i = 0; i < 80; i++) { // verschieden große Flocken: große fallen schneller und näher
      const z = Math.random();
      s.flakes.push({ x: Math.random(), y: Math.random(), r: 0.7 + z * 2, v: 0.025 + z * 0.06, z });
    }
    g = s;
    prepareArt();
    // Startort: nächstes Label auf oder unter dem Startfeld, sonst das unterste
    const below = s.labelRows.filter((r) => r >= s.start[1]);
    const row = below.length ? Math.min(...below) : s.labelRows[0];
    if (row != null) setLabel(row, false);
    return s;
  }

  function setLabel(row, announce) {
    g.labelRow = row;
    g.labelName = g.game.labels[String(row)] || "";
    const t = firstWalkable(row);
    if (t) g.cpTile = t;
    updateHud();
    if (announce && g.labelName) showToast("Willkommen in " + g.labelName + " · " + zoneKmh(row) + " km/h");
  }

  function checkZone() {
    const k = zoneKmh(pos(g.player)[1]);
    if (k === g.kmh) return;
    g.kmh = k;
    signEl.textContent = k;
    signEl.classList.remove("change");
    void signEl.offsetWidth;
    signEl.classList.add("change");
  }

  function checkLabels(cy) {
    for (const r of g.labelRows) {
      if (cy <= r && (g.labelRow == null || r < g.labelRow)) setLabel(r, true);
    }
  }

  // ---------- Tempozonen ----------
  function zoneKmh(y) {
    const rows = g.labelRows;
    if (!rows.length) return 50;
    const above = rows.filter((r) => r >= Math.round(y));
    const r = above.length ? Math.min(...above) : rows[0];
    const v = Number((g.game.zones || {})[String(r)]);
    return v > 0 ? v : 50;
  }
  const kmhFactor = (kmh) => 0.55 + 0.45 * kmh / 50;
  function speedOf(e) {
    const [x, y] = pos(e);
    const forest = isForest(charAt(Math.round(x), Math.round(y)));
    return SPEED * kmhFactor(zoneKmh(y)) * (forest ? 0.9 : 1);
  }

  // ---------- Bewegung ----------
  function advance(e, dist, decide, onCenter) {
    let guard = 0;
    while (dist > 1e-9 && guard++ < 24) {
      if (e.p === 0) {
        decide(e);
        if (!e.dir) return;
      }
      const step = Math.min(dist, 1 - e.p);
      e.p += step;
      dist -= step;
      if (e.p >= 1 - 1e-9) {
        e.cx += e.dir[0];
        e.cy += e.dir[1];
        e.p = 0;
        if (onCenter(e)) return;
      }
    }
  }

  function flip(e) {
    if (!e.dir) return;
    if (e.p > 0) {
      e.cx += e.dir[0];
      e.cy += e.dir[1];
      e.p = 1 - e.p;
      if (e.p >= 1) e.p = 0;
    }
    e.dir = opposite(e.dir);
  }

  function decidePlayer(e) {
    const n = e.next;
    if (n && walk(e.cx + n[0], e.cy + n[1])) {
      e.dir = n;
      e.next = null;
    } else if (!e.dir || !walk(e.cx + e.dir[0], e.cy + e.dir[1])) {
      e.dir = null;
    }
  }

  function onPlayerCenter(e) {
    const c = charAt(e.cx, e.cy);
    if (c === "." || c === ",") {
      g.grid[e.cy][e.cx] = c === "." ? "-" : "_";
      g.score += 10;
      g.eaten++;
      updateHud();
    } else if (c === "o") {
      g.grid[e.cy][e.cx] = "-";
      g.score += 50;
      frighten();
      updateHud();
    }
    checkLabels(e.cy);
    if (c === "Z") {
      win();
      return true;
    }
    return false;
  }

  // ---------- Wegsuche und Wahrnehmung des Geists ----------
  // BFS-Distanzfeld ab einer Kachel (-1 = nicht erreichbar), pro Kachel zwischengespeichert
  function field(tx, ty) {
    const key = ty * g.cols + tx;
    let f = g.fields.get(key);
    if (f) return f;
    if (g.fields.size > 8) g.fields.clear();
    f = new Int16Array(g.rows * g.cols).fill(-1);
    const q = [key];
    f[key] = 0;
    for (let i = 0; i < q.length; i++) {
      const k = q[i], x = k % g.cols, y = (k / g.cols) | 0;
      for (const d of DIRS) {
        const nx = x + d[0], ny = y + d[1], nk = ny * g.cols + nx;
        if (!walk(nx, ny) || f[nk] >= 0) continue;
        f[nk] = f[k] + 1;
        q.push(nk);
      }
    }
    g.fields.set(key, f);
    return f;
  }
  const dist = (f, x, y) => { const v = f[y * g.cols + x]; return v < 0 ? 9999 : v; };
  const tileOf = (e) => pos(e).map(Math.round);

  function lineOfSight(ax, ay, bx, by) {
    if (ax !== bx && ay !== by) return false;
    const n = Math.abs(bx - ax) + Math.abs(by - ay);
    if (n > SIGHT) return false;
    const dx = Math.sign(bx - ax), dy = Math.sign(by - ay);
    for (let i = 1; i < n; i++) if (!walk(ax + dx * i, ay + dy * i)) return false;
    return true;
  }

  // Sieht der Geist die Spielerin? Wenn ja, merkt er sich ihren Ort von vor REACT_TIME
  function perceive() {
    const gh = g.ghost, [px, py] = tileOf(g.player), [gx, gy] = tileOf(gh);
    g.hist.push({ t: g.t, x: px, y: py });
    while (g.hist.length > 1 && g.hist[1].t <= g.t - REACT_TIME) g.hist.shift();
    gh.pdist = dist(field(px, py), gx, gy);
    gh.sees = lineOfSight(gx, gy, px, py) || gh.pdist <= NEAR_PATH;
    if (gh.sees) {
      const h = g.hist[0];
      if (!gh.target || gh.target[0] !== h.x || gh.target[1] !== h.y) gh.arrived = false;
      gh.target = [h.x, h.y];
    } else if (g.t - (gh.sniffAt || 0) > SNIFF_TIME) {
      gh.sniffAt = g.t;
      gh.target = [px, py];
      gh.arrived = false;
    }
    if (gh.fright <= 0 && gh.sees !== gh.saw) { gh.bubble = gh.sees ? "!" : "?"; gh.bubbleT = 0.6; }
    gh.saw = gh.sees;
  }

  const ghostMode = () => (g.ghost.fright > 0 ? "verängstigt" : g.ghost.sees || !g.ghost.arrived ? "jagt" : "sucht");

  // Suchen: Ziel ist die nahe Kachel, deren Zeile der Spielerin am nächsten liegt (sie will nach oben)
  function searchDir(e, opts) {
    const py = Math.round(pos(g.player)[1]);
    const seen = new Set([e.cy * g.cols + e.cx]);
    let q = opts.map((d) => ({ x: e.cx + d[0], y: e.cy + d[1], d, n: 1 }));
    q.forEach((c) => seen.add(c.y * g.cols + c.x));
    const best = new Map(opts.map((d) => [d, 1e9]));
    for (let i = 0; i < q.length; i++) {
      const c = q[i], sc = Math.abs(c.y - py) + c.n * 0.05;
      if (sc < best.get(c.d)) best.set(c.d, sc);
      if (c.n >= 14) continue;
      for (const d of DIRS) {
        const nx = c.x + d[0], ny = c.y + d[1], k = ny * g.cols + nx;
        if (!walk(nx, ny) || seen.has(k)) continue;
        seen.add(k);
        q.push({ x: nx, y: ny, d: c.d, n: c.n + 1 });
      }
    }
    const lo = Math.min(...best.values());
    return pick(opts.filter((d) => best.get(d) < lo + 0.3));
  }

  function decideGhost(e) {
    if (e.skip) { e.skip = false; if (e.dir && walk(e.cx + e.dir[0], e.cy + e.dir[1])) return; }
    const open = DIRS.filter((d) => walk(e.cx + d[0], e.cy + d[1]));
    const back = e.dir && opposite(e.dir);
    let opts = open.filter((d) => !(back && same(d, back)));
    if (!opts.length) opts = open; // Sackgasse: umkehren
    if (!opts.length) { e.dir = null; return; }
    if (e.target && e.cx === e.target[0] && e.cy === e.target[1]) e.arrived = true;
    if (opts.length === 1) { e.dir = opts[0]; return; }
    const mode = ghostMode();
    if (mode === "sucht") { e.dir = searchDir(e, opts); return; }
    let f, sign = 1;
    if (mode === "verängstigt") { const [px, py] = tileOf(g.player); f = field(px, py); sign = -1; }
    else f = field(e.target[0], e.target[1]);
    const score = (d) => sign * dist(f, e.cx + d[0], e.cy + d[1]);
    const lo = Math.min(...opts.map(score));
    let dir = pick(opts.filter((d) => score(d) === lo));
    // Jagend darf er umkehren, wenn der Rückweg deutlich kürzer ist
    if (mode === "jagt" && back && open.some((d) => same(d, back)) && score(back) + 3 < lo) dir = back;
    e.dir = dir;
  }

  // Geist-Umkehr beim Wechsel zu "verängstigt": mitten auf dem Weg sofort, sonst beim nächsten Entscheiden
  function frighten() {
    const e = g.ghost;
    if (e.fright > 0) { e.fright = FRIGHT_TIME; return; }
    e.fright = FRIGHT_TIME;
    if (e.p > 0) flip(e);
    else if (e.dir) { e.dir = opposite(e.dir); e.skip = true; }
  }

  // ---------- Geist teleportieren ----------
  function candidates(sign, lo, hi, minEu) {
    const [px, py] = pos(g.player);
    const pr = Math.round(py), out = [];
    const f = field(Math.round(px), pr);
    for (let y = 0; y < g.rows; y++) {
      const dr = sign * (y - pr);
      if (dr < lo || dr > hi) continue;
      for (let x = 0; x < g.cols; x++) {
        if (!walk(x, y) || g.grid[y][x] === "Z" || f[y * g.cols + x] < 0) continue;
        if (Math.hypot(x - px, y - py) >= minEu) out.push([x, y]);
      }
    }
    return out;
  }

  // Spuk: Der Geist taucht knapp außer Sicht vor ihr auf und kommt ihr entgegen.
  // Nach dem Fangen erscheint er fair hinter ihr. Er kennt danach ihren Ort.
  function teleportGhost(mode) {
    const tries = mode === "spook"
      ? [[-1, 10, 12, 8], [-1, 8, 14, 7], [1, 8, 12, 7]]
      : [[1, 10, 12, 10], [1, 10, 80, 10], [-1, 10, 80, 10]];
    for (const t of tries) {
      const c = candidates(...t);
      if (!c.length) continue;
      const tile = pick(c);
      const e = g.ghost;
      puff(...pos(e), "puff");
      e.cx = tile[0]; e.cy = tile[1]; e.p = 0; e.dir = null; e.skip = false; e.fade = 0;
      e.target = tileOf(g.player); e.arrived = false;
      puff(tile[0], tile[1], "puff");
      g.spookCd = SPOOK_COOLDOWN;
      return true;
    }
    return false;
  }

  function puff(x, y, kind) { g.puffs.push({ x, y, t: 0, kind }); }

  // ---------- Spielablauf ----------
  function update(dt) {
    g.t += dt;
    for (const f of g.flakes) { f.y += f.v * dt; if (f.y > 1) { f.y = 0; f.x = Math.random(); } }
    g.puffs = g.puffs.filter((p) => (p.t += dt) < 0.6);
    updateConfetti(dt);
    const gh = g.ghost;
    gh.fade = Math.min(1, gh.fade + dt * 2.5);
    if (g.state === "caught") {
      g.caughtTimer -= dt;
      if (g.caughtTimer <= 0) afterCaught();
      return;
    }
    if (g.state !== "play") return;

    g.time += dt;
    const pl = g.player;
    pl.inv = Math.max(0, pl.inv - dt);
    if (held && !(pl.dir && same(pl.dir, held))) { pl.next = held; pl.nextAge = 0; }
    else if (pl.next && (pl.nextAge += dt) > 0.7) pl.next = null;
    gh.fright = Math.max(0, gh.fright - dt);
    g.spookCd = Math.max(0, g.spookCd - dt);

    // Umkehren geht sofort
    if (pl.next && pl.dir && same(pl.next, opposite(pl.dir))) { flip(pl); pl.next = null; }
    advance(pl, speedOf(pl) * dt, decidePlayer, onPlayerCenter);
    checkZone();
    if (g.state !== "play") return;

    const prog = Math.min(1, Math.max(0, 1 - pos(pl)[1] / (g.rows - 1)));
    perceive();
    gh.bubbleT = Math.max(0, gh.bubbleT - dt);
    const mode = ghostMode();
    const far = mode !== "verängstigt" && gh.pdist > CATCH_UP ? 1.3 : 1;
    const gs = speedOf(gh) * (0.88 + 0.1 * prog) * far * (mode === "sucht" ? 0.9 : 1) * (mode === "verängstigt" ? 0.5 : 1);
    advance(gh, gs * dt, decideGhost, () => false);

    const rowGap = Math.abs(gh.cy - Math.round(pos(pl)[1]));
    // Hängt er hinter ihr fest (oder weit weg), spukt er nach vorn
    const behind = gh.cy - Math.round(pos(pl)[1]);
    if (gh.fright <= 0 && g.spookCd <= 0 && gh.pdist > NEAR_PATH && (behind > 6 || rowGap > 12)) teleportGhost("spook");

    const a = pos(pl), b = pos(gh);
    if (Math.hypot(a[0] - b[0], a[1] - b[1]) < 0.65) {
      if (gh.fright > 0) catchGhost(b);
      else if (pl.inv <= 0) loseLife();
    }
  }

  function catchGhost(at) {
    g.score += 100;
    puff(at[0], at[1], "star");
    g.ghost.fright = 0;
    teleportGhost("respawn");
    updateHud();
  }

  function loseLife() {
    g.lives--;
    g.state = "caught";
    g.caughtTimer = 1.2;
    puff(...pos(g.player), "star");
    showBanner(g.gn + " hat dich erwischt!");
    updateHud();
  }

  function afterCaught() {
    hideBanner();
    if (g.lives <= 0) { gameOver(); return; }
    const pl = g.player;
    Object.assign(pl, { cx: g.cpTile[0], cy: g.cpTile[1], p: 0, dir: null, next: null, inv: INVULN_TIME });
    g.camX = null; // Kamera springt
    g.hist = [];
    g.ghost.fright = 0;
    teleportGhost("respawn");
    g.state = "play";
  }

  function win() {
    g.state = "won";
    const c = ["#e8b04b", "#c0352b", "#f6efe4", "#2c6a48", "#4a78c8"];
    for (let i = 0; i < 90; i++) {
      g.confetti.push({ x: Math.random(), y: -Math.random() * 0.4, vx: (Math.random() - 0.5) * 0.15, vy: 0.15 + Math.random() * 0.25, r: 2 + Math.random() * 3, c: pick(c), a: Math.random() * 6 });
    }
    showOverlay(resultCard("Geschafft!", g.game.goal, true));
  }

  function gameOver() {
    g.state = "over";
    const text = "Das war knapp! " + g.gn + " war diesmal schneller. Probier es gleich noch einmal, ihr schafft das.";
    showOverlay(resultCard("Game over", text, false));
  }

  function updateConfetti(dt) {
    for (const c of g.confetti) { c.x += c.vx * dt; c.y += c.vy * dt; c.a += dt * 6; if (c.y > 1.05) { c.y = -0.05; c.x = Math.random(); } }
  }

  // ---------- Eingabe ----------
  function setNext(d) {
    if (!g || g.state !== "play") return;
    g.player.next = d;
    g.player.nextAge = 0;
  }

  function onKey(ev) {
    if (!dlg || !dlg.open) return;
    const k = { ArrowUp: UP, w: UP, W: UP, ArrowDown: DOWN, s: DOWN, S: DOWN, ArrowLeft: LEFT, a: LEFT, A: LEFT, ArrowRight: RIGHT, d: RIGHT, D: RIGHT }[ev.key];
    if (!k) return;
    ev.preventDefault();
    setNext(k);
  }

  function onPointerDown(ev) {
    // Taps auf Buttons/Overlay nicht abfangen, sonst feuert der Klick nie
    if (ev.target.closest && ev.target.closest(".game-overlay, .game-pad")) return;
    swipe = { id: ev.pointerId, x: ev.clientX, y: ev.clientY };
    try { stage.setPointerCapture(ev.pointerId); } catch (e) { /* egal */ }
  }
  function onPointerMove(ev) {
    if (!swipe || swipe.id !== ev.pointerId) return;
    const dx = ev.clientX - swipe.x, dy = ev.clientY - swipe.y;
    if (Math.hypot(dx, dy) <= 18) return;
    setNext(Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? RIGHT : LEFT) : (dy > 0 ? DOWN : UP));
    swipe.x = ev.clientX;
    swipe.y = ev.clientY;
  }
  function onPointerUp(ev) {
    if (swipe && swipe.id === ev.pointerId) swipe = null;
  }

  // ---------- Oberfläche ----------
  function build() {
    dlg = el("dialog", "game-dialog");
    hud = el("div", "game-hud");
    heartsEl = el("div", "game-hearts");
    placeEl = el("div", "game-place");
    signEl = el("span", "game-limit");
    const right = el("div", "game-stats");
    scoreEl = el("strong", "game-score");
    cookieEl = el("span", "game-cookies");
    right.append(scoreEl, cookieEl);
    const close = el("button", "game-close", "×");
    close.type = "button";
    close.setAttribute("aria-label", "Spiel schließen");
    close.addEventListener("click", () => dlg.close());
    hud.append(heartsEl, signEl, placeEl, right, close);

    stage = el("div", "game-stage");
    canvas = el("canvas", "game-canvas");
    ctx = canvas.getContext("2d");
    overlay = el("div", "game-overlay");
    overlay.hidden = true;
    banner = el("div", "game-banner");
    toast = el("div", "game-toast");
    stage.append(canvas, toast, banner, buildPad(), overlay);
    dlg.append(hud, stage);
    document.body.append(dlg);

    stage.addEventListener("pointerdown", onPointerDown);
    stage.addEventListener("pointermove", onPointerMove);
    stage.addEventListener("pointerup", onPointerUp);
    stage.addEventListener("pointercancel", onPointerUp);
    window.addEventListener("keydown", onKey);
    window.addEventListener("resize", layout);
    window.addEventListener("orientationchange", layout);
    document.addEventListener("visibilitychange", () => { last = 0; });
    dlg.addEventListener("close", stop);
  }

  function updateHud() {
    heartsEl.replaceChildren();
    for (let i = 0; i < 3; i++) heartsEl.append(el("span", "game-heart" + (i < g.lives ? "" : " lost"), "♥"));
    placeEl.textContent = g.labelName;
    g.kmh = zoneKmh(pos(g.player)[1]);
    signEl.textContent = g.kmh;
    scoreEl.textContent = g.score;
    cookieEl.textContent = g.eaten + "/" + g.total + " Plätzchen";
  }

  function showOverlay(card) {
    overlay.replaceChildren(card);
    overlay.hidden = false;
  }
  function hideOverlay() { overlay.hidden = true; overlay.replaceChildren(); }

  function showBanner(text) {
    banner.textContent = text;
    banner.classList.add("show");
  }
  function hideBanner() { banner.classList.remove("show"); }

  function showToast(text) {
    toast.textContent = text;
    toast.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.remove("show"), 2600);
  }

  function button(text, cls, fn) {
    const b = el("button", "game-btn" + (cls ? " " + cls : ""), text);
    b.type = "button";
    b.addEventListener("click", fn);
    return b;
  }

  function introCard() {
    const c = el("div", "game-card");
    c.append(
      el("p", "eyebrow", "Los geht’s"),
      el("h2", null, "Wischen zum Steuern"),
      el("p", null, "Wische in die Richtung, in die " + g.pn + " laufen soll. Sammle die Plätzchen, schnapp dir die Sterne und weiche " + g.gn + " aus. Mit einem Stern kannst du " + g.gn + " kurz verjagen."),
      button("Los geht’s", "", beginPlay)
    );
    return c;
  }

  function resultCard(title, text, won) {
    const c = el("div", "game-card");
    c.append(el("p", "eyebrow", won ? "Ziel erreicht" : "Leider verloren"), el("h2", null, title));
    if (won) {
      const m = Math.floor(g.time / 60), s = Math.floor(g.time % 60);
      const stats = el("dl", "game-result");
      [["Punkte", g.score], ["Plätzchen", g.eaten + "/" + g.total], ["Zeit", String(m).padStart(2, "0") + ":" + String(s).padStart(2, "0")]]
        .forEach(([k, v]) => { const d = el("div"); d.append(el("dt", null, k), el("dd", null, v)); stats.append(d); });
      c.append(stats);
    }
    String(text || "").split(/\n\s*\n/).filter(Boolean).forEach((t) => c.append(el("p", null, t.trim())));
    c.append(button("Nochmal", "", () => Labyrinth.start(g.game)), button("Schließen", "secondary", () => dlg.close()));
    return c;
  }

  function beginPlay() {
    hideOverlay();
    g.state = "play";
    g.ghost.target = tileOf(g.player);
    if (g.labelName) showToast(g.labelName + " · " + zoneKmh(g.labelRow) + " km/h");
  }

  // ---------- Schleife ----------
  function stop() {
    cancelAnimationFrame(raf);
    raf = 0;
    clearTimeout(toastTimer);
    swipe = null;
    held = null;
  }

  function frame(now) {
    raf = requestAnimationFrame(frame);
    const dt = last ? Math.min((now - last) / 1000, 0.05) : 0;
    last = now;
    if (!g) return;
    update(dt);
    draw(dt);
  }

  // Steuerkreuz unten als Alternative zum Wischen. Die ganze Fläche ist eine Taste:
  // die Richtung ergibt sich aus der Fingerposition zur Mitte, Gleiten wechselt sie.
  function buildPad() {
    const pad = el("div", "game-pad");
    const arms = {};
    [["up", UP, "▲"], ["left", LEFT, "◀"], ["right", RIGHT, "▶"], ["down", DOWN, "▼"]].forEach(([cls, d, sym]) => {
      arms[cls] = el("span", "game-pad-btn " + cls, sym);
      pad.append(arms[cls]);
    });
    const knob = el("span", "game-pad-knob");
    pad.append(el("span", "game-pad-mid"), knob);
    let active = null;
    const press = (ev) => {
      const r = pad.getBoundingClientRect();
      const dx = ev.clientX - (r.left + r.width / 2), dy = ev.clientY - (r.top + r.height / 2);
      const k = Math.min(1, (r.width / 2 - 20) / Math.max(1, Math.hypot(dx, dy)));
      knob.style.transform = `translate(${dx * k}px, ${dy * k}px)`;
      knob.classList.add("on");
      if (Math.hypot(dx, dy) < 10) return;
      const name = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? "right" : "left") : (dy > 0 ? "down" : "up");
      if (name === active) return;
      if (active) arms[active].classList.remove("on");
      active = name;
      arms[name].classList.add("on");
      held = { up: UP, down: DOWN, left: LEFT, right: RIGHT }[name];
      setNext(held);
    };
    const release = () => {
      if (active) arms[active].classList.remove("on");
      active = null;
      held = null;
      knob.classList.remove("on");
      knob.style.transform = "";
    };
    pad.addEventListener("pointerdown", (ev) => {
      ev.preventDefault();
      try { pad.setPointerCapture(ev.pointerId); } catch (e) { /* egal */ }
      press(ev);
    });
    pad.addEventListener("pointermove", (ev) => { if (active || ev.buttons) press(ev); });
    pad.addEventListener("pointerup", release);
    pad.addEventListener("pointercancel", release);
    return pad;
  }

  function layout() {
    if (!dlg || !dlg.open || !g) return;
    const r = stage.getBoundingClientRect();
    W = Math.max(1, r.width);
    H = Math.max(1, r.height);
    dpr = Math.min(window.devicePixelRatio || 1, 3);
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    ts = Math.round(clamp(Math.min(W / 9.5, H / 13), 30, 60));
    g.camX = null;
    // Vignette: nur ein Verlauf, nur auf dem Canvas
    vig = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.3, W / 2, H / 2, Math.hypot(W, H) / 2);
    vig.addColorStop(0, "rgba(34,46,72,0)");
    vig.addColorStop(1, "rgba(34,46,72,0.6)");
    sprites.clear();
    draw(0); // Canvas wurde geleert: sofort neu zeichnen, kein leerer Frame
  }

  // ---------- Zeichnen ----------
  // Palette: gedämpfte Winterabend-Töne, Gold bleibt der Akzent
  const C = {
    bg: "#2a3446", snow: "#dfe6ec", snow2: "#cdd7df", snowHi: "#f3f6f9", snowShade: "#b9c4cf",
    road: "#8d949c", bank: "#e9eef2", edge: "rgba(48,62,86,0.42)",
    forest: "#b8a690", forestBank: "#e2d9ca", forestEdge: "rgba(84,66,50,0.4)",
    water: "#7fa0b5", waterDeep: "#5c7d93", ice: "#c6dae5",
    twig: "#7d6a5e", warm: "#ffd98a", gold: "#f2c46b",
  };
  const WALLS = ["#efe3cf", "#e8c9bd", "#c9d6c3", "#c8d5e0", "#e6cf9e"];
  const ROOFS = ["#a8655a", "#6f7a86", "#8a6a55"];
  const SPR_TREES = ["#4a665b", "#5d7b6f", "#6a887b"];

  function poly(p) {
    ctx.beginPath();
    ctx.moveTo(p[0], p[1]);
    for (let i = 2; i < p.length; i += 2) ctx.lineTo(p[i], p[i + 1]);
    ctx.closePath();
  }
  const disc = (x, y, r, col) => { ctx.fillStyle = col; ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.fill(); };
  function ln(x1, y1, x2, y2, w, col) {
    ctx.strokeStyle = col;
    ctx.lineWidth = w;
    ctx.lineCap = "round";
    ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
  }
  function rrect4(x, y, w, h, tl, tr, br, bl) {
    ctx.beginPath();
    ctx.moveTo(x + tl, y);
    ctx.lineTo(x + w - tr, y); ctx.arcTo(x + w, y, x + w, y + tr, tr);
    ctx.lineTo(x + w, y + h - br); ctx.arcTo(x + w, y + h, x + w - br, y + h, br);
    ctx.lineTo(x + bl, y + h); ctx.arcTo(x, y + h, x, y + h - bl, bl);
    ctx.lineTo(x, y + tl); ctx.arcTo(x, y, x + tl, y, tl);
    ctx.closePath();
  }
  // Einheitsraum: Koordinaten in Kachelbruchteilen, Ursprung unten Mitte (Gebäude, Bäume)
  let org = [0, 0], uk = 1;
  function unit(tx, ty, k) {
    ctx.save();
    ctx.translate(tx, ty);
    ctx.scale(k, k);
    org = [tx, ty]; uk = k;
  }
  const glowAt = (wx, wy, r) => glows.push([org[0] + wx * uk, org[1] + wy * uk, r || 0.6, 0.26]);

  // Kleine Sprites (Bäume, Büsche) in Kachelgröße, bei Größenänderung neu erzeugt
  const sprites = new Map();
  function sprite(key, fn) {
    let sp = sprites.get(key);
    if (sp) return sp;
    const w = ts * 1.4, h = ts * 2, ax = w / 2, ay = h - ts * 0.08;
    const c = document.createElement("canvas");
    c.width = Math.ceil(w * dpr);
    c.height = Math.ceil(h * dpr);
    const main = ctx;
    ctx = c.getContext("2d");
    ctx.scale(dpr, dpr);
    unit(ax, ay, ts);
    fn();
    ctx.restore();
    ctx = main;
    sp = { c, w, h, ax, ay };
    sprites.set(key, sp);
    return sp;
  }
  function putSprite(sp, cx, base, k) {
    ctx.drawImage(sp.c, cx - sp.ax * k, base - sp.ay * k, sp.w * k, sp.h * k);
  }

  // Karte vorbereiten: zusammenhängende Blöcke (große Gebäude, Felder) einmal per Flood-Fill
  function blocks(ch) {
    const { rows, cols, grid } = g;
    const id = new Int16Array(rows * cols).fill(-1), list = [];
    for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
      if (grid[y][x] !== ch || id[y * cols + x] >= 0) continue;
      const b = { n: list.length, x0: x, y0: y, x1: x, y1: y, stamp: -1 };
      list.push(b);
      const st = [[x, y]];
      id[y * cols + x] = b.n;
      while (st.length) {
        const [cx, cy] = st.pop();
        b.x0 = Math.min(b.x0, cx); b.x1 = Math.max(b.x1, cx);
        b.y0 = Math.min(b.y0, cy); b.y1 = Math.max(b.y1, cy);
        for (const d of DIRS) {
          const nx = cx + d[0], ny = cy + d[1];
          if (nx < 0 || ny < 0 || nx >= cols || ny >= rows || grid[ny][nx] !== ch || id[ny * cols + nx] >= 0) continue;
          id[ny * cols + nx] = b.n;
          st.push([nx, ny]);
        }
      }
    }
    return { id, list };
  }
  function prepareArt() {
    g.art = { s: blocks("s"), f: blocks("#"), zone: Array.from({ length: g.rows }, (_, y) => zoneKmh(y)), warm: 0, frame: 0 };
  }
  const blockAt = (set, x, y) => set.list[set.id[y * g.cols + x]];
  const isWater = (x, y) => { const c = charAt(x, y); return c === "w" || c === "="; };
  const isRoad = (c) => c === "." || c === "-" || c === "o" || c === "E" || c === "P" || c === "Z";

  // Kamera folgt weich in beiden Achsen, schaut leicht in Laufrichtung voraus
  function updateCam(dt) {
    const pl = g.player, [x, y] = pos(pl);
    const want = pl.dir && g.state === "play" ? pl.dir : [0, 0];
    const kl = 1 - Math.exp(-dt * 3);
    g.look[0] += (want[0] - g.look[0]) * kl;
    g.look[1] += (want[1] - g.look[1]) * kl;
    const cw = g.cols * ts, ch = g.rows * ts;
    const fit = (t, size, view) => (size <= view ? (size - view) / 2 : clamp(t, 0, size - view));
    const tx = fit((x + 0.5 + g.look[0] * 1.5) * ts - W / 2, cw, W);
    // Mit Steuerkreuz darf die Kamera unten etwas über die Karte hinaus, damit es nichts verdeckt
    const padSpace = touchPad ? H * 0.5 : 0;
    const ty = fit((y + 0.5 + g.look[1] * 1.5) * ts - H * (touchPad ? 0.48 : 0.6), ch + padSpace, H);
    if (g.camX == null) { g.camX = tx; g.camY = ty; return; }
    const k = 1 - Math.exp(-dt * 6);
    g.camX += (tx - g.camX) * k;
    g.camY += (ty - g.camY) * k;
  }

  function draw(dt) {
    if (!W) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = C.bg;
    ctx.fillRect(0, 0, W, H);

    updateCam(dt);
    const cx = Math.round(g.camX * dpr) / dpr, cy = Math.round(g.camY * dpr) / dpr;
    const a = g.art;
    a.warm += ((a.zone[clamp(Math.round(pos(g.player)[1]), 0, g.rows - 1)] <= 50 ? 1 : 0) - a.warm) * Math.min(1, dt * 1.5);

    ctx.save();
    ctx.translate(-cx, -cy);
    const x0 = Math.max(0, Math.floor(cx / ts)), x1 = Math.min(g.cols - 1, Math.ceil((cx + W) / ts));
    const y0 = Math.max(0, Math.floor(cy / ts)), y1 = Math.min(g.rows - 1, Math.ceil((cy + H) / ts));
    drawTerrain(x0, y0, x1, y1);
    drawObjects(x0, y0, x1, y1);
    drawGlows();
    for (const r of g.labelRows) if (r >= y0 - 1 && r <= y1 + 1) drawSign(r);
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) drawItem(x, y);
    drawEntities();
    drawPuffs();
    ctx.restore();

    if (a.warm > 0.01) { // leichter Lichtschimmer in Ortschaften
      ctx.fillStyle = "rgba(255,190,120," + (0.045 * a.warm).toFixed(3) + ")";
      ctx.fillRect(0, 0, W, H);
    }
    ctx.fillStyle = vig;
    ctx.fillRect(0, 0, W, H);
    drawGhostHint();
    drawSnow();
    drawConfetti();
  }

  // ---- Boden: Schnee, Wasser, Wege, Felder ----
  const pathTiles = [], waterTiles = [];
  function drawTerrain(x0, y0, x1, y1) {
    ctx.save();
    ctx.beginPath(); // nichts über den Kartenrand hinaus malen
    ctx.rect(0, 0, g.cols * ts, g.rows * ts);
    ctx.clip();
    ctx.fillStyle = C.snow;
    ctx.fillRect(x0 * ts, y0 * ts, (x1 - x0 + 1) * ts, (y1 - y0 + 1) * ts);
    pathTiles.length = waterTiles.length = 0;
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const c = g.grid[y][x], px = x * ts, py = y * ts;
      if (c === "=") { waterTiles.push(x, y); continue; }
      if (WALKABLE.includes(c)) { pathTiles.push(x, y); continue; }
      if (c === "w") waterTiles.push(x, y);
      else drawSnowPatch(x, y, px, py);
    }
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) if (g.grid[y][x] === "#") drawField(x, y);
    drawWater();
    drawRoads();
    for (let i = 0; i < pathTiles.length; i += 2) drawPathDetail(pathTiles[i], pathTiles[i + 1]);
    for (let i = 0; i < waterTiles.length; i += 2) if (g.grid[waterTiles[i + 1]][waterTiles[i]] === "=") drawBridge(waterTiles[i], waterTiles[i + 1]);
    ctx.restore();
  }

  // Weich gerundete Fläche: Kanten dort, wo `same` nicht weitergeht; `inset` zieht sie dort ein.
  // Konvexe Ecken werden rund, Innenecken bekommen eine kleine Rundung in der Farbe darunter.
  function soft(x, y, same, inset, col, under, rad) {
    const px = x * ts, py = y * ts, R = rad || ts * 0.3;
    const u = !same(x, y - 1), d = !same(x, y + 1), l = !same(x - 1, y), r = !same(x + 1, y);
    const iu = u ? inset : 0, id = d ? inset : 0, il = l ? inset : 0, ir = r ? inset : 0;
    const k = Math.max(0, R - inset);
    ctx.fillStyle = col;
    rrect4(px + il, py + iu, ts - il - ir, ts - iu - id, u && l ? k : 0, u && r ? k : 0, d && r ? k : 0, d && l ? k : 0);
    ctx.fill();
    ctx.fillStyle = under;
    for (const dx of [-1, 1]) for (const dy of [-1, 1]) {
      if (!same(x + dx, y) || !same(x, y + dy) || same(x + dx, y + dy)) continue;
      const qx = px + (dx > 0 ? ts : 0), qy = py + (dy > 0 ? ts : 0);
      const a0 = dx > 0 ? Math.PI : 0, a1 = dy > 0 ? -Math.PI / 2 : Math.PI / 2;
      const del = ((a1 - a0) + 3 * Math.PI) % (2 * Math.PI) - Math.PI;
      ctx.beginPath();
      ctx.moveTo(qx, qy);
      ctx.arc(qx, qy, R + inset, a0, a1, del < 0);
      ctx.closePath();
      ctx.fill();
    }
  }

  function drawRoads() {
    const sb = Math.max(1, ts * 0.035), bk = ts * 0.1;
    const tabs = {
      road: [[0, C.edge, C.snow], [sb, C.bank, C.edge], [sb + bk, C.road, C.bank]],
      forest: [[0, C.forestEdge, C.snow], [sb, C.forestBank, C.forestEdge], [sb + bk, C.forest, C.forestBank]],
    };
    for (let layer = 0; layer < 3; layer++) {
      for (let i = 0; i < pathTiles.length; i += 2) {
        const x = pathTiles[i], y = pathTiles[i + 1];
        const t = tabs[isForest(g.grid[y][x]) ? "forest" : "road"][layer];
        soft(x, y, walk, t[0], t[1], t[2]);
      }
    }
  }

  function drawPathDetail(x, y) {
    const c = g.grid[y][x], px = x * ts, py = y * ts, forest = isForest(c);
    // Spuren und Schneereste
    if (rnd(x, y, 4) > 0.45) {
      ctx.fillStyle = forest ? "rgba(92,72,56,0.16)" : "rgba(233,238,242,0.22)";
      ctx.beginPath();
      ctx.ellipse(px + (0.25 + rnd(x, y, 5) * 0.5) * ts, py + (0.25 + rnd(x, y, 6) * 0.5) * ts, ts * (0.1 + rnd(x, y, 13) * 0.1), ts * 0.05, rnd(x, y, 14), 0, 7);
      ctx.fill();
    }
    // Mittellinie auf geraden Straßenstücken in schnellen Zonen
    if (!forest && g.art.zone[y] >= 70) {
      const u = walk(x, y - 1), d = walk(x, y + 1), l = walk(x - 1, y), r = walk(x + 1, y);
      ctx.fillStyle = "rgba(244,240,222,0.65)";
      const w = Math.max(2, ts * 0.06);
      if (u && d && !l && !r) ctx.fillRect(px + ts / 2 - w / 2, py + ts * 0.8, w, ts * 0.4);
      else if (l && r && !u && !d) ctx.fillRect(px + ts * 0.8, py + ts / 2 - w / 2, ts * 0.4, w);
    }
    if (c === "Z") drawGoal(px, py);
  }

  function drawGoal(px, py) {
    const s = ts / 4;
    for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) {
      ctx.fillStyle = (i + j) % 2 ? "rgba(255,255,255,0.5)" : "rgba(48,62,86,0.28)";
      ctx.fillRect(px + i * s, py + j * s, s, s);
    }
    const pulse = reduced() ? 1 : 0.8 + 0.2 * Math.sin(g.t * 4);
    const gr = ctx.createRadialGradient(px + ts / 2, py + ts / 2, 0, px + ts / 2, py + ts / 2, ts * 1.4);
    gr.addColorStop(0, "rgba(242,196,107," + 0.65 * pulse + ")");
    gr.addColorStop(1, "rgba(242,196,107,0)");
    ctx.fillStyle = gr;
    ctx.fillRect(px - ts, py - ts, ts * 3, ts * 3);
  }

  // Weiche Schneewehen, über Kachelgrenzen hinweg, damit kein Raster entsteht
  function drawSnowPatch(x, y, px, py) {
    const r = (k) => rnd(x, y, k);
    ctx.fillStyle = "rgba(248,251,253,0.5)";
    ctx.beginPath();
    ctx.ellipse(px + r(1) * ts, py + r(2) * ts, ts * (0.35 + r(3) * 0.35), ts * (0.18 + r(4) * 0.15), r(5) * 3, 0, 7);
    ctx.fill();
    ctx.fillStyle = "rgba(150,168,188,0.13)";
    ctx.beginPath();
    ctx.ellipse(px + r(6) * ts, py + r(7) * ts, ts * (0.3 + r(8) * 0.35), ts * (0.15 + r(9) * 0.12), r(10) * 3, 0, 7);
    ctx.fill();
    if (r(11) > 0.7) disc(px + r(12) * ts, py + r(13) * ts, Math.max(1, ts * 0.025), "rgba(255,255,255,0.9)");
  }

  function drawWater() {
    const sb = Math.max(1, ts * 0.04), bk = ts * 0.09;
    const layers = [[0, C.waterDeep, C.snow], [sb, C.ice, C.waterDeep], [sb + bk, C.water, C.ice]];
    for (const [ins, col, under] of layers) {
      for (let i = 0; i < waterTiles.length; i += 2) soft(waterTiles[i], waterTiles[i + 1], isWater, ins, col, under, ts * 0.34);
    }
    const t = reduced() ? 0 : g.t;
    for (let i = 0; i < waterTiles.length; i += 2) {
      const x = waterTiles[i], y = waterTiles[i + 1], px = x * ts, py = y * ts;
      for (let k = 0; k < 2; k++) { // Glitzern
        const lx = px + (0.2 + rnd(x, y, 60 + k) * 0.5) * ts + Math.sin(t * 0.5 + rnd(x, y, 66 + k) * 6) * ts * 0.05;
        const ly = py + (0.2 + rnd(x, y, 62 + k) * 0.6) * ts;
        ln(lx, ly, lx + ts * (0.15 + rnd(x, y, 64 + k) * 0.2), ly, Math.max(1, ts * 0.03),
          "rgba(255,255,255," + (0.22 + 0.14 * Math.sin(t * 0.9 + k * 2 + rnd(x, y, 68) * 6)).toFixed(2) + ")");
      }
      if (rnd(x, y, 70) > 0.7) { // Eisscholle
        const fx = px + (0.3 + rnd(x, y, 71) * 0.4) * ts + Math.sin(t * 0.25 + rnd(x, y, 72) * 6) * ts * 0.04;
        const fy = py + (0.3 + rnd(x, y, 73) * 0.4) * ts;
        ctx.fillStyle = "rgba(60,90,115,0.25)";
        ctx.beginPath(); ctx.ellipse(fx + 1, fy + 2, ts * 0.17, ts * 0.08, 0.2, 0, 7); ctx.fill();
        ctx.fillStyle = "#e6f0f5";
        ctx.beginPath(); ctx.ellipse(fx, fy, ts * 0.16, ts * 0.075, 0.2, 0, 7); ctx.fill();
      }
    }
  }

  function drawBridge(x, y) {
    const px = x * ts, py = y * ts, vert = isWater(x - 1, y) && isWater(x + 1, y);
    const stone = rnd(x, y, 80) > 0.5;
    ctx.save();
    if (!vert) { // waagerecht: Koordinaten drehen, damit nur eine Richtung gezeichnet wird
      ctx.translate(px + ts, py);
      ctx.rotate(Math.PI / 2);
    } else ctx.translate(px, py);
    const s = ts, dx = s * 0.1, dw = s * 0.8;
    ctx.fillStyle = "rgba(30,50,70,0.3)"; // Schatten auf dem Wasser
    ctx.fillRect(dx - 2, 2, dw + 4, s);
    ctx.fillStyle = stone ? "#b9b5ad" : "#b09478"; // Fahrbahn aus Stein oder Holzbohlen
    ctx.fillRect(dx, -1, dw, s + 2);
    ctx.fillStyle = stone ? "rgba(90,90,95,0.18)" : "rgba(80,56,40,0.35)";
    for (let k = 0; k < 6; k++) ctx.fillRect(dx, s * (0.08 + k * 0.17), dw, Math.max(1, s * 0.025));
    ctx.fillStyle = "rgba(233,238,242,0.4)";
    ctx.fillRect(dx + dw * 0.3, -1, dw * 0.4, s + 2);
    const w = Math.max(3, s * 0.13);
    for (const rx of [dx - w * 0.2, dx + dw - w * 0.8]) { // Geländer mit Schneekappe
      ctx.fillStyle = stone ? "#7f7c76" : "#6b5440";
      ctx.fillRect(rx, -1, w, s + 2);
      ctx.fillStyle = C.snowHi;
      ctx.fillRect(rx + w * 0.15, -1, w * 0.7, s + 2);
      if (!stone) for (let k = 0; k < 3; k++) ctx.fillRect(rx - w * 0.15, s * (0.12 + k * 0.38), w * 1.3, Math.max(2, s * 0.07));
    }
    ctx.restore();
  }

  function drawField(x, y) {
    const px = x * ts, py = y * ts, same = (a, b) => charAt(a, b) === "#";
    const b = blockAt(g.art.f, x, y), horiz = rnd(b.x0, b.y0, 31) > 0.5, seed = rnd(b.x0, b.y0, 37) * 6;
    soft(x, y, same, 0, "rgba(120,100,88,0.22)", C.snow, ts * 0.22);
    soft(x, y, same, Math.max(1, ts * 0.04), "#eef2f5", "rgba(120,100,88,0.22)", ts * 0.22);
    // Weiche, leicht gewellte Furchen, die über Kachelgrenzen durchlaufen
    const n = 3, m = ts * 0.12;
    const a = same(x - 1, y) ? 0 : m, e = same(x + 1, y) ? 0 : m;
    const t = same(x, y - 1) ? 0 : m, bt = same(x, y + 1) ? 0 : m;
    ctx.lineCap = "round";
    for (let i = 0; i < n; i++) {
      const o = (i + 0.5) / n * ts;
      [["rgba(132,112,98,0.26)", 0, 1.6], ["rgba(255,255,255,0.55)", 1.6, 1.1]].forEach(([col, off, wdt]) => {
        ctx.strokeStyle = col;
        ctx.lineWidth = Math.max(1, ts * 0.028 * wdt);
        ctx.beginPath();
        for (let k = 0; k <= 4; k++) {
          const u = k / 4, wave = Math.sin(((horiz ? x : y) + u) * 1.3 + seed + i * 0.7) * ts * 0.05;
          const X = horiz ? px + a + u * (ts - a - e) : px + o + wave + off;
          const Y = horiz ? py + o + wave + off : py + t + u * (ts - t - bt);
          k ? ctx.lineTo(X, Y) : ctx.moveTo(X, Y);
        }
        ctx.stroke();
      });
    }
    ctx.lineCap = "butt";
  }

  // ---- Objekte: zeilenweise von oben nach unten, damit Hohes Niedrigeres überdeckt ----
  function drawObjects(x0, y0, x1, y1) {
    const stamp = ++g.art.frame;
    for (let y = y0; y <= Math.min(g.rows - 1, y1 + 2); y++) {
      for (let x = Math.max(0, x0 - 1); x <= Math.min(g.cols - 1, x1 + 1); x++) {
        const c = g.grid[y][x], px = x * ts, py = y * ts;
        if (c === "h") drawHouse(x, y, px, py);
        else if (c === "k") drawChurch(x, y, px, py);
        else if (c === "m") drawMill(x, y, px, py);
        else if (c === "s") {
          const b = blockAt(g.art.s, x, y);
          if (b.stamp !== stamp) { b.stamp = stamp; drawBig(b); }
        } else if (c === "#") drawFieldProps(x, y, px, py);
        else if (c === "B") drawTreeTile(x, y, px, py, true);
        else if (c === "." || c === "-") drawLantern(x, y, px, py);
        else if (!WALKABLE.includes(c) && c !== "w") drawTreeTile(x, y, px, py, false);
      }
    }
  }

  // ---- Bäume ----
  function fir(form, tint) { // Einheitsraum, Fuß bei (0,0)
    const h = [0.82, 1.12, 1.5][form], w = [0.64, 0.8, 0.62][form], tiers = [2, 3, 4][form];
    const col = SPR_TREES[tint];
    ctx.fillStyle = "rgba(60,78,105,0.22)";
    ctx.beginPath(); ctx.ellipse(0.02, 0.02, w * 0.5, 0.07, 0, 0, 7); ctx.fill();
    ctx.fillStyle = "#6b5546";
    ctx.fillRect(-0.04, -0.14, 0.08, 0.15);
    for (let i = 0; i < tiers; i++) {
      const top = -h + i * h * (0.72 / tiers);
      const b = top + h * (0.34 + 0.2 / tiers) + 0.04, hw = (w / 2) * (0.5 + 0.5 * (i + 1) / tiers);
      ctx.fillStyle = col;
      poly([0, top, hw, b, -hw, b]);
      ctx.fill();
      ctx.fillStyle = "rgba(30,50,60,0.2)"; // rechte Hälfte im Schatten
      poly([0, top, hw, b, 0, b]);
      ctx.fill();
      // dicke Schneeauflage mit Zipfeln
      const f = 0.62, sy = top + (b - top) * f, sw = hw * f;
      ctx.fillStyle = C.snowHi;
      poly([0, top - 0.015, sw, sy, sw * 0.55, sy - 0.02, sw * 0.2, sy + 0.03, -sw * 0.25, sy - 0.015, -sw * 0.6, sy + 0.025, -sw, sy]);
      ctx.fill();
      disc(hw * 0.78, b - 0.015, 0.04, C.snowHi);
      disc(-hw * 0.7, b - 0.02, 0.035, C.snowHi);
    }
    disc(0, -h - 0.005, 0.035, C.snowHi);
  }

  function bare(variant) { // kahler Laubbaum mit verzweigten Ästen und Schnee
    ctx.fillStyle = "rgba(60,78,105,0.22)";
    ctx.beginPath(); ctx.ellipse(0.02, 0.02, 0.32, 0.07, 0, 0, 7); ctx.fill();
    const rr = (a, b) => rnd(variant, a, b + 90);
    const twig = (x, y, ang, len, wd, depth, id) => {
      const x2 = x + Math.sin(ang) * len, y2 = y - Math.cos(ang) * len;
      ln(x, y, x2, y2, wd, C.twig);
      if (depth > 1 && Math.abs(ang) > 0.35) ln(x - 0.004, y - 0.012, x2 - 0.004, y2 - 0.012, wd * 0.45, C.snowHi); // Schnee obenauf
      if (depth === 0) { disc(x2, y2, 0.018, C.snowHi); return; }
      if (depth > 0 && depth < 3) disc(x2, y2 + 0.008, 0.026 * (1 + rr(id, 3) * 0.5), C.snowHi);
      const n = depth > 1 ? 2 : 3;
      for (let i = 0; i < n; i++) {
        const spread = (i - (n - 1) / 2) * (0.55 + rr(id + i, 4) * 0.3);
        twig(x2, y2, ang * 0.35 + spread, len * (0.62 + rr(id + i, 5) * 0.14), wd * 0.65, depth - 1, id * 3 + i + 1);
      }
    };
    twig(0, 0.01, (rr(1, 1) - 0.5) * 0.15, 0.34 + rr(2, 2) * 0.12, 0.075, 4, 1);
    disc(0, 0.005, 0.05, C.snowHi);
    ctx.fillStyle = C.snowHi;
    ctx.beginPath(); ctx.ellipse(0, 0.015, 0.1, 0.03, 0, 0, 7); ctx.fill();
  }

  function mound(variant) { // kleiner verschneiter Busch
    ctx.fillStyle = "rgba(60,78,105,0.2)";
    ctx.beginPath(); ctx.ellipse(0, 0.01, 0.2, 0.05, 0, 0, 7); ctx.fill();
    ctx.fillStyle = variant ? "#6f8a7c" : C.twig;
    for (let i = 0; i < 4; i++) ln(-0.1 + i * 0.07, 0, -0.12 + i * 0.08, -0.14 - (i % 2) * 0.04, 0.025, ctx.fillStyle);
    ctx.fillStyle = C.snowHi;
    ctx.beginPath(); ctx.ellipse(0, -0.05, 0.2, 0.1, 0, Math.PI, 0); ctx.closePath(); ctx.fill();
    ctx.fillStyle = "rgba(150,168,188,0.35)";
    ctx.beginPath(); ctx.ellipse(0.05, -0.03, 0.14, 0.04, 0, 0, 7); ctx.fill();
  }

  function drawTreeTile(x, y, px, py, leaf) {
    const r = (k) => rnd(x, y, k), s = ts;
    const near = (dx, dy) => walk(x + dx, y + dy);
    const edge = near(0, 1) || near(0, -1) || near(1, 0) || near(-1, 0);
    const jx = (r(7) - 0.5) * 0.2, jy = (r(8) - 0.5) * 0.2;
    if (leaf) {
      const v = Math.floor(r(9) * 3);
      putSprite(sprite("B" + v, () => bare(v)), px + s * (0.5 + jx), py + s * (0.95 + jy), 1.05 + r(10) * 0.3);
    } else {
      const two = r(70) > 0.64, tint = Math.floor(r(71) * 3);
      if (two) {
        for (let i = 0; i < 2; i++) {
          const form = r(72 + i) > 0.5 ? 1 : 0, ox = (i ? 0.26 : -0.26) + (r(74 + i) - 0.5) * 0.1, oy = (i ? 0.02 : -0.04) + jy * 0.4;
          putSprite(sprite("F" + form + (tint + i) % 3, () => fir(form, (tint + i) % 3)), px + s * (0.5 + ox), py + s * (0.95 + oy), 0.82 + r(76 + i) * 0.2);
        }
      } else {
        const form = r(72) < 0.3 ? 0 : r(72) < 0.62 ? 1 : 2;
        putSprite(sprite("F" + form + tint, () => fir(form, tint)), px + s * (0.5 + jx), py + s * (0.95 + jy), 0.85 + r(73) * 0.3);
      }
    }
    if (edge && r(75) > 0.55) { // Unterholz am Wegrand
      const v = r(77) > 0.5 ? 1 : 0;
      putSprite(sprite("M" + v, () => mound(v)), px + s * (0.25 + r(78) * 0.5), py + s * (0.9 + r(79) * 0.08), 0.9 + r(80) * 0.4);
    }
  }

  // Zaunpfähle am Feldrand und gelegentlich ein Heuballen
  function drawFieldProps(x, y, px, py) {
    const same = (a, b) => charAt(a, b) === "#", r = (k) => rnd(x, y, 90 + k), s = ts;
    if (r(0) > 0.55) {
      const free = [[0, -1], [0, 1], [-1, 0], [1, 0]].filter(([dx, dy]) => !same(x + dx, y + dy));
      const side = free[Math.floor(r(1) * free.length)];
      for (let i = 0; side && i < 3; i++) {
        const t = 0.2 + i * 0.3;
        const fx = px + s * (side[1] ? t : side[0] > 0 ? 0.94 : 0.06), fy = py + s * (side[0] ? t + 0.12 : side[1] > 0 ? 0.96 : 0.14);
        ctx.fillStyle = "#9b8268";
        ctx.fillRect(fx - s * 0.025, fy - s * 0.13, s * 0.05, s * 0.13);
        disc(fx, fy - s * 0.13, s * 0.032, C.snowHi);
      }
    }
    if (r(2) > 0.92) {
      const cx = px + s * (0.3 + r(3) * 0.4), cy = py + s * (0.55 + r(4) * 0.2);
      ctx.fillStyle = "rgba(60,78,105,0.2)";
      ctx.beginPath(); ctx.ellipse(cx, cy + s * 0.16, s * 0.2, s * 0.05, 0, 0, 7); ctx.fill();
      ctx.fillStyle = "#d4b676";
      ctx.beginPath(); ctx.arc(cx, cy, s * 0.17, 0, 7); ctx.fill();
      ctx.strokeStyle = "#a88c54"; ctx.lineWidth = Math.max(1, s * 0.02);
      ctx.beginPath(); ctx.arc(cx, cy, s * 0.1, 0, 7); ctx.stroke();
      ctx.fillStyle = C.snowHi;
      ctx.beginPath(); ctx.ellipse(cx, cy - s * 0.1, s * 0.15, s * 0.07, 0, Math.PI, 0); ctx.fill();
    }
  }

  // ---- Laternen in Ortschaften ----
  function drawLantern(x, y, px, py) {
    if (g.art.zone[y] > 50 || rnd(x, y, 50) > 0.3 || (x + 2 * y) % 3) return;
    const side = [[0, -1], [-1, 0], [1, 0], [0, 1]].find(([dx, dy]) => { const c = charAt(x + dx, y + dy); return !walk(x + dx, y + dy) && c !== "w"; });
    if (!side) return;
    const s = ts, hx = px + s * (0.5 + side[0] * 0.38), hy = py + s * (0.5 + side[1] * 0.38);
    ctx.fillStyle = "#47566b";
    ctx.fillRect(hx - s * 0.018, hy - s * 0.3, s * 0.036, s * 0.3);
    ctx.fillRect(hx - s * 0.06, hy, s * 0.12, s * 0.035);
    ctx.fillStyle = "#47566b";
    ctx.beginPath(); ctx.moveTo(hx - s * 0.07, hy - s * 0.3); ctx.lineTo(hx, hy - s * 0.37); ctx.lineTo(hx + s * 0.07, hy - s * 0.3); ctx.fill();
    disc(hx, hy - s * 0.26, s * 0.045, "#ffe9b0");
    glows.push([px + s * (0.5 + side[0] * 0.18), py + s * (0.5 + side[1] * 0.18), 1.3, 0.3]);
  }

  let glows = [];
  function drawGlows() {
    for (const [x, y, r, a] of glows) {
      const gr = ctx.createRadialGradient(x, y, 0, x, y, ts * r);
      gr.addColorStop(0, "rgba(255,196,110," + a + ")");
      gr.addColorStop(1, "rgba(255,180,90,0)");
      ctx.fillStyle = gr;
      ctx.fillRect(x - ts * r, y - ts * r, ts * r * 2, ts * r * 2);
    }
    glows = [];
  }

  // ---- Gebäude (Einheitsraum, Ursprung unten Mitte der Kachel) ----
  function snowRoof(pts, w) { // dicke Schneekante entlang einer Dachlinie
    ctx.strokeStyle = C.snowHi;
    ctx.lineWidth = w;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.beginPath();
    ctx.moveTo(pts[0], pts[1]);
    for (let i = 2; i < pts.length; i += 2) ctx.lineTo(pts[i], pts[i + 1]);
    ctx.stroke();
  }
  function windowAt(cx, cy, w, h, lit, glow) {
    ctx.fillStyle = "#fbf3e2";
    ctx.fillRect(cx - w / 2 - 0.018, cy - h / 2 - 0.018, w + 0.036, h + 0.036);
    ctx.fillStyle = lit ? C.warm : "#8c9db3";
    ctx.fillRect(cx - w / 2, cy - h / 2, w, h);
    ctx.fillStyle = "rgba(251,243,226,0.9)";
    ctx.fillRect(cx - 0.008, cy - h / 2, 0.016, h);
    ctx.fillRect(cx - w / 2, cy - 0.008, w, 0.016);
    if (lit && glow !== false) glowAt(cx, cy);
  }
  function door(cx, w, h) {
    ctx.fillStyle = "#7b5a45";
    rrect4(cx - w / 2, -h, w, h, w * 0.45, w * 0.45, 0, 0); ctx.fill();
    disc(cx + w * 0.22, -h * 0.45, 0.012, "#e6c98a");
    ctx.fillStyle = C.snowHi;
    ctx.fillRect(cx - w * 0.6, -0.025, w * 1.2, 0.03);
  }
  function smoke(cx, cy) {
    const t = reduced() ? 0.5 : (g.t * 0.25 + cx * 3.1) % 1;
    for (let i = 0; i < 3; i++) {
      const k = (t + i / 3) % 1;
      disc(cx + Math.sin(k * 5 + i) * 0.04 + k * 0.08, cy - k * 0.5, 0.03 + k * 0.05, "rgba(238,242,247," + (0.6 * (1 - k)).toFixed(2) + ")");
    }
  }
  function chimney(cx, cy) {
    ctx.fillStyle = "#9a6b5d";
    ctx.fillRect(cx - 0.045, cy - 0.2, 0.09, 0.22);
    ctx.fillStyle = C.snowHi;
    ctx.fillRect(cx - 0.06, cy - 0.23, 0.12, 0.05);
    smoke(cx, cy - 0.24);
  }
  function fence(x1, x2) { // Gartenzaun-Andeutung
    ctx.fillStyle = "#b69b7f";
    ctx.fillRect(x1, -0.09, x2 - x1, 0.022);
    const n = Math.max(2, Math.round((x2 - x1) / 0.07));
    for (let i = 0; i <= n; i++) {
      const fx = x1 + (x2 - x1) * i / n;
      ctx.fillRect(fx - 0.014, -0.13, 0.028, 0.13);
      disc(fx, -0.13, 0.02, C.snowHi);
    }
  }

  function drawHouse(x, y, px, py) {
    const s = ts, H = (dx, dy) => charAt(x + dx, y + dy) === "h";
    const jl = H(-1, 0), jr = H(1, 0), ju = H(0, -1);
    let sx = x;
    while (charAt(sx - 1, y) === "h") sx--;
    const row = jl || jr, rk = row ? sx : x;
    const k = (0.9 + rnd(rk, y, 44) * 0.12) * (ju ? 0.88 : 1);
    const oy = (rnd(rk, y, 45) - 0.5) * 0.1, ox = row ? 0 : (rnd(x, y, 46) - 0.5) * 0.2;
    const kind = row ? (rnd(sx, y, 42) > 0.55 ? 4 : 1) : [0, 2, 3, 4, 1, 0][Math.floor(rnd(x, y, 43) * 6)];
    const wall = WALLS[Math.floor(rnd(x, y, 41) * WALLS.length)];
    const roof = ROOFS[Math.floor(rnd(sx, y, 40) * ROOFS.length)];
    const lit = (i) => rnd(x, y, 11 + i) > 0.3;
    const L = jl ? -0.56 / k : kind === 3 ? -0.46 : -0.4, R = jr ? 0.56 / k : kind === 3 ? 0.46 : 0.4;
    unit(px + s * (0.5 + ox), py + s * (0.95 + oy), s * k);
    ctx.fillStyle = "rgba(60,78,105,0.2)";
    ctx.beginPath(); ctx.ellipse((L + R) / 2, 0.02, (R - L) / 2 + 0.05, 0.07, 0, 0, 7); ctx.fill();
    const top = kind === 3 ? -0.4 : -0.5;
    ctx.fillStyle = kind === 3 ? "#c4a583" : wall;
    ctx.fillRect(L, top, R - L, -top);
    ctx.fillStyle = "rgba(60,70,95,0.1)";
    ctx.fillRect(L, -0.12, R - L, 0.12);
    ctx.fillStyle = "rgba(125,112,105,0.4)";
    ctx.fillRect(L, -0.05, R - L, 0.05);
    if (kind === 2) { // Fachwerk
      ctx.strokeStyle = "#7a5c48"; ctx.lineWidth = 0.03;
      ctx.strokeRect(L + 0.03, top + 0.04, R - L - 0.06, -top - 0.1);
      ln(0, top + 0.04, 0, -0.06, 0.03, "#7a5c48");
      ln(L + 0.03, top + 0.04, -0.02, -0.06, 0.025, "#7a5c48");
      ln(R - 0.03, top + 0.04, 0.02, -0.06, 0.025, "#7a5c48");
    }
    if (kind === 3) for (let i = 1; i < 8; i++) ln(L + (R - L) * i / 8, top, L + (R - L) * i / 8, 0, 0.012, "rgba(100,70,50,0.35)");

    if (kind === 0 || kind === 2) { // Giebel zur Straße
      ctx.fillStyle = roof;
      poly([L - 0.07, top + 0.05, 0, -0.98, R + 0.07, top + 0.05]); ctx.fill();
      snowRoof([L - 0.07, top + 0.05, 0, -0.98, R + 0.07, top + 0.05], 0.09);
      ctx.fillStyle = C.snowHi;
      poly([-0.2, -0.78, 0, -0.97, 0.2, -0.78, 0.1, -0.74, 0, -0.8, -0.1, -0.74]); ctx.fill();
      windowAt(0, -0.64, 0.1, 0.1, lit(2));
      if (rnd(x, y, 47) > 0.5) chimney(R * 0.55, -0.7);
    } else if (kind === 3) { // Scheune
      ctx.fillStyle = "#8a6a55";
      poly([L - 0.06, -0.34, L + 0.1, -0.7, -0.0, -0.92, R - 0.1, -0.7, R + 0.06, -0.34]); ctx.fill();
      snowRoof([L - 0.06, -0.34, L + 0.1, -0.7, 0, -0.92, R - 0.1, -0.7, R + 0.06, -0.34], 0.09);
      ctx.fillStyle = "#9a7a5f";
      ctx.fillRect(-0.16, -0.32, 0.32, 0.32);
      ln(-0.16, -0.32, 0.16, 0, 0.02, "#6b4f3b"); ln(0.16, -0.32, -0.16, 0, 0.02, "#6b4f3b");
      ctx.strokeStyle = "#6b4f3b"; ctx.lineWidth = 0.025; ctx.strokeRect(-0.16, -0.32, 0.32, 0.32);
      windowAt(0, -0.55, 0.09, 0.08, lit(2), false);
    } else { // Traufseite: lange Dachlinie, an Nachbarn durchgehend
      const rl = jl ? L : L - 0.06, rr = jr ? R : R + 0.06, lt = jl ? L : L + 0.12, rt = jr ? R : R - 0.12, ty = kind === 4 ? -0.84 : -0.88;
      ctx.fillStyle = roof;
      poly([rl, -0.45, lt, ty, rt, ty, rr, -0.45]); ctx.fill();
      ctx.fillStyle = "rgba(0,0,0,0.1)";
      for (let i = 1; i < 4; i++) ctx.fillRect(rl, -0.45 + (ty + 0.45) * i / 4, rr - rl, 0.012);
      if (kind === 4) { // Quergiebel
        ctx.fillStyle = roof;
        poly([-0.2, -0.45, 0, -0.98, 0.2, -0.45]); ctx.fill();
        ctx.fillStyle = "rgba(255,255,255,0.12)";
        poly([-0.2, -0.45, 0, -0.98, 0, -0.45]); ctx.fill();
        snowRoof([-0.2, -0.45, 0, -0.98, 0.2, -0.45], 0.08);
        windowAt(0, -0.64, 0.09, 0.1, lit(2));
      }
      snowRoof([lt, ty, rt, ty], 0.11);
      snowRoof([rl, -0.45, rr, -0.45], 0.05);
      if (!jl) snowRoof([rl, -0.45, lt, ty], 0.06);
      if (!jr) snowRoof([rr, -0.45, rt, ty], 0.06);
      if (rnd(x, y, 47) > 0.4) chimney(R * (kind === 4 ? 0.62 : 0.4) , ty + 0.1);
    }
    // Fenster und Tür
    if (kind !== 3) {
      const door_x = rnd(x, y, 48) > 0.5 ? 0.2 : -0.2;
      if (kind === 4 || kind === 1 || rnd(x, y, 49) > 0.4) windowAt(-door_x * (jl || jr ? 0.9 : 1), -0.26, 0.12, 0.14, lit(0));
      door(door_x, 0.13, 0.26);
      if (kind === 1 && !jl && !jr) windowAt(-door_x * 1.6, -0.26, 0.1, 0.12, lit(1));
    }
    if (!(jl || jr) && rnd(x, y, 51) > 0.45) fence(-0.5, -0.24), fence(0.24, 0.5);
    ctx.fillStyle = "rgba(246,249,252,0.95)";
    ctx.beginPath(); ctx.ellipse((L + R) / 2, 0.01, (R - L) / 2 + 0.04, 0.035, 0, 0, 7); ctx.fill();
    ctx.restore();
  }

  function drawChurch(x, y, px, py) {
    const s = ts, K = (dx) => charAt(x + dx, y) === "k";
    const jl = K(-1), jr = K(1), tower = !jl && charAt(x, y - 1) !== "k";
    const stone = "#e4dbcd", slate = "#6f7a86";
    unit(px + s * 0.5, py + s * 0.95, s);
    ctx.fillStyle = "rgba(60,78,105,0.2)";
    ctx.beginPath(); ctx.ellipse(0, 0.02, 0.55, 0.07, 0, 0, 7); ctx.fill();
    // Kirchenschiff
    const nl = jl ? -0.56 : tower ? 0 : -0.42, nr = jr ? 0.56 : 0.44;
    ctx.fillStyle = stone;
    ctx.fillRect(nl, -0.46, nr - nl, 0.46);
    ctx.fillStyle = "rgba(60,70,95,0.1)";
    ctx.fillRect(nl, -0.1, nr - nl, 0.1);
    const lt = jl || tower ? nl : nl + 0.12, rt = jr ? nr : nr - 0.12;
    ctx.fillStyle = slate;
    poly([jl || tower ? nl : nl - 0.05, -0.45, lt, -0.86, rt, -0.86, jr ? nr : nr + 0.05, -0.45]); ctx.fill();
    snowRoof([lt, -0.86, rt, -0.86], 0.11);
    snowRoof([jl || tower ? nl : nl - 0.05, -0.45, jr ? nr : nr + 0.05, -0.45], 0.05);
    const wins = tower ? [0.28] : [-0.2, 0.2];
    for (const wx of wins) {
      if (wx > nr - 0.08 || wx < nl + 0.08) continue;
      ctx.fillStyle = "#fbf3e2";
      rrect4(wx - 0.07, -0.37, 0.14, 0.27, 0.07, 0.07, 0, 0); ctx.fill();
      ctx.fillStyle = C.warm;
      rrect4(wx - 0.05, -0.35, 0.1, 0.23, 0.05, 0.05, 0, 0); ctx.fill();
      glowAt(wx, -0.24);
    }
    if (tower) {
      ctx.fillStyle = "#d9cfc0";
      ctx.fillRect(-0.34, -1.02, 0.46, 1.02);
      ctx.fillStyle = "rgba(60,70,95,0.14)";
      ctx.fillRect(-0.08, -1.02, 0.2, 1.02);
      ctx.fillStyle = "rgba(125,112,105,0.4)";
      ctx.fillRect(-0.34, -0.06, 0.46, 0.06);
      ctx.fillStyle = "#59667a"; // Schallluke
      rrect4(-0.2, -0.9, 0.18, 0.2, 0.09, 0.09, 0, 0); ctx.fill();
      disc(-0.11, -0.44, 0.09, "#fbf3e2"); // Uhr
      ln(-0.11, -0.44, -0.11, -0.5, 0.015, "#47566b"); ln(-0.11, -0.44, -0.07, -0.43, 0.015, "#47566b");
      ctx.fillStyle = "#d1b3a5"; // Turmhelm
      ctx.fillStyle = slate;
      poly([-0.38, -1.0, -0.11, -1.8, 0.16, -1.0]); ctx.fill();
      ctx.fillStyle = "rgba(0,0,0,0.12)";
      poly([-0.11, -1.8, 0.16, -1.0, -0.11, -1.0]); ctx.fill();
      snowRoof([-0.38, -1.0, -0.11, -1.8], 0.05); snowRoof([-0.11, -1.8, 0.16, -1.0], 0.05);
      snowRoof([-0.38, -1.0, 0.16, -1.0], 0.05);
      const gold = "#d9a441";
      if (rnd(x, y, 52) > 0.5) { ln(-0.11, -1.8, -0.11, -1.98, 0.025, gold); ln(-0.19, -1.9, -0.03, -1.9, 0.025, gold); }
      else { // Wetterhahn
        ln(-0.11, -1.8, -0.11, -1.92, 0.02, gold);
        ctx.fillStyle = gold;
        ctx.beginPath(); ctx.ellipse(-0.11, -1.95, 0.06, 0.035, 0, 0, 7); ctx.fill();
        poly([-0.16, -1.97, -0.2, -2.04, -0.13, -1.98]); ctx.fill();
        disc(-0.07, -1.99, 0.02, gold);
      }
    }
    ctx.restore();
  }

  function wheel(cx, cy, r, ang) {
    ctx.strokeStyle = "#6b4f3b"; ctx.lineWidth = 0.05;
    ctx.beginPath(); ctx.arc(cx, cy, r, 0, 7); ctx.stroke();
    for (let i = 0; i < 8; i++) {
      const a = ang + i * Math.PI / 4, ca = Math.cos(a), sa = Math.sin(a);
      ln(cx, cy, cx + ca * r, cy + sa * r, 0.025, "#7d5f48");
      ln(cx + ca * r * 0.92, cy + sa * r * 0.92, cx + ca * r * 1.13, cy + sa * r * 1.13, 0.06, "#8a6a55"); // Schaufeln
    }
    disc(cx, cy, 0.05, "#5a4332");
  }

  // Nebeneinanderliegende m-Kacheln sind EIN Mühlengebäude mit EINEM Rad
  function drawMill(x, y, px, py) {
    if (charAt(x - 1, y) === "m") return;
    let n = 1;
    while (charAt(x + n, y) === "m") n++;
    const s = ts, half = n / 2;
    const wl = isWater(x - 1, y), wr = isWater(x + n, y);
    let wd = -1;
    for (let i = n - 1; i >= 0; i--) if (isWater(x + i, y + 1)) { wd = i; break; }
    const side = wr ? 1 : wl ? -1 : 0; // Rad seitlich am Wasser, sonst vorn im Bach darunter
    unit(px + s * half, py + s * 0.95, s);
    ctx.fillStyle = "rgba(60,78,105,0.2)";
    ctx.beginPath(); ctx.ellipse(0, 0.02, half * 0.98, 0.07, 0, 0, 7); ctx.fill();
    const w = half - 0.1;
    if (side) millWheel(side * (w + 0.12), -0.22, 0.36, side, false);
    // Gebäude
    ctx.fillStyle = "#dcc9a6";
    ctx.fillRect(-w, -0.62, w * 2, 0.62);
    ctx.fillStyle = "rgba(60,70,95,0.1)";
    ctx.fillRect(-w, -0.12, w * 2, 0.12);
    ctx.strokeStyle = "#7a5c48"; ctx.lineWidth = 0.025;
    ctx.strokeRect(-w + 0.03, -0.59, w * 2 - 0.06, 0.54);
    for (let i = 1; i < n * 2; i++) ln(-w + i * w / n, -0.59, -w + i * w / n, -0.05, 0.02, "#7a5c48");
    ctx.fillStyle = "#8a6a55";
    poly([-w - 0.08, -0.58, -w + 0.3, -1.08, w - 0.3, -1.08, w + 0.08, -0.58]); ctx.fill();
    snowRoof([-w - 0.08, -0.58, -w + 0.3, -1.08, w - 0.3, -1.08, w + 0.08, -0.58], 0.1);
    ln(-w + 0.45, -0.98, -w + 0.45, -1.2, 0.03, "#6b4f3b"); // Aufzugsbalken
    door(-w + 0.3, 0.13, 0.26);
    for (let i = 0; i < n; i++) windowAt(-w + 0.75 + i * 0.95, -0.36, 0.11, 0.12, rnd(x + i, y, 53) > 0.3);
    if (!side && wd >= 0) millWheel(-half + wd + 0.5, 0.3, 0.34, 0, true);
    ctx.restore();
  }

  // Rad mit Achslager, unten im Wasser: Schaum an der Wasserlinie, Unterteil vom Wasser verdeckt
  function millWheel(cx, cy, r, side, front) {
    const ang = reduced() ? 0.3 : g.t * 0.6;
    const waterline = front ? 0.12 : cy + r * 0.45;
    if (side) ln(cx - side * r, cy, cx, cy, 0.07, "#5a4332"); // Achse zur Hauswand
    wheel(cx, cy, r, ang);
    ctx.fillStyle = "rgba(127,160,181,0.82)";
    ctx.fillRect(cx - r * 1.25, waterline, r * 2.5, cy + r * 1.2 - waterline);
    ctx.fillStyle = "rgba(255,255,255,0.75)";
    for (let i = -2; i <= 2; i++) {
      const wob = reduced() ? 0 : Math.sin(g.t * 3 + i) * 0.02;
      ctx.beginPath(); ctx.ellipse(cx + i * r * 0.45, waterline + wob, r * 0.22, 0.035, 0, 0, 7); ctx.fill();
    }
  }

  function drawBig(b) {
    const s = ts, x0 = b.x0 * s, y0 = b.y0 * s, w = (b.x1 - b.x0 + 1) * s, h = (b.y1 - b.y0 + 1) * s;
    const n = b.x1 - b.x0 + 1, r = (k) => rnd(b.x0, b.y0, 100 + k);
    const rh = Math.min(s * 1.0, h * 0.42), wallTop = y0 + rh * 0.8, bottom = y0 + h - s * 0.06;
    const wall = ["#e9dcc2", "#e4cdbf", "#d9dccf", "#d2dde6"][Math.floor(r(0) * 4)];
    const roof = r(1) > 0.5 ? "#6f7a86" : "#a8655a";
    ctx.fillStyle = "rgba(60,78,105,0.22)";
    ctx.beginPath(); ctx.ellipse(x0 + w / 2, bottom + s * 0.03, w * 0.52, s * 0.09, 0, 0, 7); ctx.fill();
    const towers = [[x0 + s * 0.02, 1]];
    if (n >= 4) towers.push([x0 + w - s * 0.02, -1]);
    // Baukörper
    ctx.fillStyle = wall;
    ctx.fillRect(x0 + s * 0.04, wallTop, w - s * 0.08, bottom - wallTop);
    ctx.fillStyle = "rgba(60,70,95,0.1)";
    ctx.fillRect(x0 + s * 0.04, bottom - s * 0.25, w - s * 0.08, s * 0.25);
    ctx.fillStyle = "rgba(125,112,105,0.4)";
    ctx.fillRect(x0 + s * 0.04, bottom - s * 0.07, w - s * 0.08, s * 0.07);
    // Fenster
    const floors = Math.max(1, Math.floor((bottom - wallTop - s * 0.2) / (s * 0.75))), fh = (bottom - wallTop - s * 0.1) / floors;
    const doorCol = Math.floor(n / 2);
    unit(0, 0, 1);
    for (let i = 0; i < n; i++) {
      if ((i === 0 || (i === n - 1 && n >= 4))) continue;
      for (let j = 0; j < floors; j++) {
        const cx = x0 + (i + 0.5) * s, cy = wallTop + fh * (j + 0.5) + s * 0.04;
        if (i === doorCol && j === floors - 1) continue;
        ctx.fillStyle = "#fbf3e2";
        rrect4(cx - s * 0.13, cy - s * 0.2, s * 0.26, s * 0.4, s * 0.13, s * 0.13, 0, 0); ctx.fill();
        const lit = rnd(b.x0 + i, b.y0 + j, 105) > 0.3;
        ctx.fillStyle = lit ? C.warm : "#8c9db3";
        rrect4(cx - s * 0.1, cy - s * 0.17, s * 0.2, s * 0.34, s * 0.1, s * 0.1, 0, 0); ctx.fill();
        ctx.fillStyle = "rgba(251,243,226,0.9)";
        ctx.fillRect(cx - 1, cy - s * 0.17, 2, s * 0.34);
        if (lit) glows.push([cx, cy, 0.6, 0.24]);
      }
    }
    // Portal
    const dcx = x0 + (doorCol + (n % 2 ? 0.5 : 0)) * s;
    ctx.fillStyle = "#7b5a45";
    rrect4(dcx - s * 0.2, bottom - s * 0.55, s * 0.4, s * 0.55, s * 0.2, s * 0.2, 0, 0); ctx.fill();
    ctx.fillStyle = "#fbf3e2";
    ctx.fillRect(dcx - s * 0.26, bottom - s * 0.04, s * 0.52, s * 0.06);
    // Walmdach
    ctx.fillStyle = roof;
    poly([x0 - s * 0.04, wallTop + s * 0.04, x0 + rh * 0.75, y0, x0 + w - rh * 0.75, y0, x0 + w + s * 0.04, wallTop + s * 0.04]); ctx.fill();
    ctx.fillStyle = "rgba(0,0,0,0.1)";
    for (let i = 1; i < 4; i++) ctx.fillRect(x0 - s * 0.04, wallTop + s * 0.04 - (wallTop - y0 + s * 0.04) * i / 4, w + s * 0.08, 2);
    snowRoof([x0 + rh * 0.75, y0, x0 + w - rh * 0.75, y0], s * 0.13);
    snowRoof([x0 - s * 0.04, wallTop + s * 0.04, x0 + w + s * 0.04, wallTop + s * 0.04], s * 0.06);
    snowRoof([x0 - s * 0.04, wallTop + s * 0.04, x0 + rh * 0.75, y0], s * 0.07);
    snowRoof([x0 + w + s * 0.04, wallTop + s * 0.04, x0 + w - rh * 0.75, y0], s * 0.07);
    // Schornsteine
    for (let i = 0; i < Math.min(2, n - 1); i++) {
      const cx = x0 + w * (0.3 + 0.4 * i + (r(2 + i) - 0.5) * 0.1);
      ctx.save(); ctx.translate(cx, y0 + rh * 0.55); ctx.scale(s, s); chimney(0, 0); ctx.restore();
    }
    // Türmchen
    for (const [tx, dir] of towers) {
      const tw = s * 0.74, cx = tx + dir * tw / 2, top = y0 - s * 0.1;
      ctx.fillStyle = "#dccfb9";
      ctx.fillRect(cx - tw / 2, top, tw, bottom - top);
      ctx.fillStyle = "rgba(60,70,95,0.12)";
      ctx.fillRect(cx, top, tw / 2, bottom - top);
      ctx.fillStyle = "rgba(125,112,105,0.4)";
      ctx.fillRect(cx - tw / 2, bottom - s * 0.07, tw, s * 0.07);
      ctx.fillStyle = "#59667a";
      rrect4(cx - s * 0.06, top + s * 0.18, s * 0.12, s * 0.22, s * 0.06, s * 0.06, 0, 0); ctx.fill();
      ctx.fillStyle = "#a8655a";
      poly([cx - tw * 0.62, top + s * 0.02, cx, top - s * 0.85, cx + tw * 0.62, top + s * 0.02]); ctx.fill();
      ctx.fillStyle = "rgba(0,0,0,0.12)";
      poly([cx, top - s * 0.85, cx + tw * 0.62, top + s * 0.02, cx, top + s * 0.02]); ctx.fill();
      snowRoof([cx - tw * 0.62, top + s * 0.02, cx, top - s * 0.85, cx + tw * 0.62, top + s * 0.02], s * 0.07);
      ln(cx, top - s * 0.85, cx, top - s * 1.0, s * 0.03, "#d9a441");
      disc(cx, top - s * 1.0, s * 0.04, "#d9a441");
    }
    ctx.restore();
  }


  function drawSign(row) {
    const name = g.game.labels[String(row)];
    const e = firstWalkable(row);
    if (!name || !e) return;
    // gesamte begehbare Spanne der Zeile bestimmen
    let a = 0, b = g.cols - 1;
    while (a < g.cols && !walk(a, row)) a++;
    while (b >= 0 && !walk(b, row)) b--;
    const left = a >= g.cols - 1 - b;
    const k = ts / 25, pad = 6 * k, sr = 9 * k;
    const room = (left ? a : g.cols - 1 - b) * ts - pad - sr * 2 - 4 * k;
    if (room < ts) return;
    const font = (n) => "800 " + n.toFixed(1) + "px Nunito, system-ui, sans-serif";
    let size = 11.5 * k;
    ctx.font = font(size);
    let tw = ctx.measureText(name).width;
    while (tw + pad * 2 > room && size > 8 * k) { size -= 0.5; ctx.font = font(size); tw = ctx.measureText(name).width; }
    let label = name;
    while (tw + pad * 2 > room && label.length > 2) { label = label.slice(0, -2) + "…"; tw = ctx.measureText(label).width; }
    const w = Math.round(tw + pad * 2), h = Math.round(19 * k);
    const x = left ? a * ts - 3 - w : (b + 1) * ts + 3;
    const y = Math.round(row * ts + (ts - h) / 2);
    ctx.fillStyle = "rgba(34,46,72,0.3)";
    ctx.fillRect(x + 1, y + 2, w, h);
    ctx.fillStyle = "#f3d04a";
    roundRect(x, y, w, h, 3 * k);
    ctx.fill();
    ctx.strokeStyle = "#232d3d";
    ctx.lineWidth = 1.6 * k;
    roundRect(x + 1.5 * k, y + 1.5 * k, w - 3 * k, h - 3 * k, 2 * k);
    ctx.stroke();
    ctx.fillStyle = "#232d3d";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(label, x + w / 2, y + h / 2 + 0.5);
    // rundes Tempo-Schild daneben
    const kmh = zoneKmh(row), sx = left ? x - sr - 3 : x + w + sr + 3, sy = y + h / 2;
    if (sx - sr < 0 || sx + sr > g.cols * ts) return;
    ctx.fillStyle = "#fbfcfd";
    ctx.beginPath(); ctx.arc(sx, sy, sr, 0, 7); ctx.fill();
    ctx.strokeStyle = "#c4584d";
    ctx.lineWidth = 2 * k;
    ctx.beginPath(); ctx.arc(sx, sy, sr - k, 0, 7); ctx.stroke();
    ctx.fillStyle = "#232d3d";
    ctx.font = font((kmh > 99 ? 6.5 : 9) * k);
    ctx.fillText(kmh, sx, sy + 0.5);
  }

  function roundRect(x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function drawItem(x, y) {
    const c = g.grid[y][x];
    const cx = x * ts + ts / 2, cy = y * ts + ts / 2;
    if (c === "." || c === ",") {
      const r = ts * 0.13;
      ctx.fillStyle = "rgba(34,46,72,0.2)";
      ctx.beginPath(); ctx.ellipse(cx + r * 0.1, cy + r * 0.9, r * 0.9, r * 0.35, 0, 0, 7); ctx.fill();
      ctx.fillStyle = "#9b6234"; // Zimtplätzchen mit Zuckerguss-Punkt
      ctx.beginPath(); ctx.arc(cx, cy, r, 0, 7); ctx.fill();
      ctx.fillStyle = "#b67c4b";
      ctx.beginPath(); ctx.arc(cx - r * 0.12, cy - r * 0.12, r * 0.78, 0, 7); ctx.fill();
      ctx.fillStyle = "#fbeed6";
      ctx.beginPath(); ctx.arc(cx - r * 0.3, cy - r * 0.3, r * 0.3, 0, 7); ctx.fill();
      ctx.beginPath(); ctx.arc(cx + r * 0.35, cy + r * 0.25, r * 0.14, 0, 7); ctx.fill();
    } else if (c === "o") {
      const k = reduced() ? 1 : 1 + 0.12 * Math.sin(g.t * 6);
      const gr = ctx.createRadialGradient(cx, cy, 0, cx, cy, ts * 0.85);
      gr.addColorStop(0, "rgba(242,196,107,0.55)");
      gr.addColorStop(1, "rgba(242,196,107,0)");
      ctx.fillStyle = gr;
      ctx.fillRect(cx - ts, cy - ts, ts * 2, ts * 2);
      star(cx, cy, ts * 0.38 * k);
    }
  }

  function star(cx, cy, r) {
    ctx.beginPath();
    for (let i = 0; i < 10; i++) {
      const a = -Math.PI / 2 + (i * Math.PI) / 5, rr = i % 2 ? r * 0.45 : r;
      ctx[i ? "lineTo" : "moveTo"](cx + Math.cos(a) * rr, cy + Math.sin(a) * rr);
    }
    ctx.closePath();
    ctx.fillStyle = "#f2c46b";
    ctx.fill();
    ctx.strokeStyle = "#fff3c9";
    ctx.lineWidth = 1.2;
    ctx.stroke();
  }

  function drawEntities() {
    drawGhost();
    drawPlayer();
  }

  function circleImage(img, cx, cy, r) {
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, 7);
    ctx.clip();
    ctx.drawImage(img, cx - r, cy - r, r * 2, r * 2);
    ctx.restore();
  }

  function drawPlayer() {
    const pl = g.player, [x, y] = pos(pl);
    const moving = pl.dir && g.state === "play";
    const bob = moving && !reduced() ? Math.sin(g.t * 16) * ts * 0.04 : 0;
    const cx = (x + 0.5) * ts, cy = (y + 0.5) * ts + bob;
    if (pl.inv > 0 && Math.floor(g.t * 10) % 2) ctx.globalAlpha = 0.35;
    const r = ts * 0.5;
    ctx.fillStyle = "rgba(34,46,72,0.3)";
    ctx.beginPath(); ctx.ellipse(cx, (y + 0.5) * ts + ts * 0.42, r * 0.8, ts * 0.08, 0, 0, 7); ctx.fill();
    ctx.save();
    ctx.shadowColor = "rgba(34,46,72,0.5)";
    ctx.shadowBlur = ts * 0.2;
    ctx.fillStyle = "#c4584d";
    ctx.beginPath(); ctx.arc(cx, cy, r, 0, 7); ctx.fill();
    ctx.restore();
    if (ready(g.imgPlayer)) circleImage(g.imgPlayer, cx, cy, r);
    else {
      ctx.fillStyle = "#f6efe4";
      ctx.font = "700 " + Math.round(ts * 0.6) + "px Fraunces, Georgia, serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText((g.pn[0] || "?").toUpperCase(), cx, cy + ts * 0.03);
    }
    ctx.strokeStyle = "#f2c46b";
    ctx.lineWidth = Math.max(2.5, ts * 0.08);
    ctx.beginPath(); ctx.arc(cx, cy, r, 0, 7); ctx.stroke();
    ctx.globalAlpha = 1;
  }

  function drawGhost() {
    const gh = g.ghost, [x, y] = pos(gh), s = ts;
    const fl = reduced() ? 0 : Math.sin(g.t * 3 + 1) * s * 0.05;
    const cx = (x + 0.5) * s, cy = (y + 0.5) * s + fl;
    const fright = gh.fright > 0;
    const white = !fright || (gh.fright < 1.5 && Math.floor(gh.fright * 6) % 2 === 0);
    ctx.globalAlpha = gh.fade;
    ctx.fillStyle = "rgba(34,46,72,0.32)";
    ctx.beginPath(); ctx.ellipse(cx, (y + 0.5) * s + s * 0.5, s * 0.42, s * 0.08, 0, 0, 7); ctx.fill();

    // Laken ca. 1.25 Kacheln hoch, Kopf mit Gesicht Ø 0.82
    const bw = s * 0.98, left = cx - bw / 2, right = cx + bw / 2, hr = bw / 2;
    const hy = cy - s * 0.21, bottom = cy + s * 0.54, n = 4;
    ctx.beginPath();
    ctx.moveTo(left, bottom);
    ctx.lineTo(left, hy);
    ctx.arc(cx, hy, hr, Math.PI, 0);
    ctx.lineTo(right, bottom);
    for (let i = 0; i < n; i++) {
      const x1 = right - ((i + 0.5) * bw) / n, x2 = right - ((i + 1) * bw) / n;
      const amp = reduced() ? s * 0.08 : s * 0.09 * Math.cos(g.t * 6 + i * 1.6);
      ctx.quadraticCurveTo(x1, bottom + (i % 2 ? -1 : 1) * Math.abs(amp) * (i % 2 ? 1 : 1.2) + (i % 2 ? -s * 0.02 : s * 0.1), x2, bottom);
    }
    ctx.closePath();
    const gr = ctx.createLinearGradient(0, hy - hr, 0, bottom);
    if (white && !fright) { gr.addColorStop(0, "#ffffff"); gr.addColorStop(1, "#e6edf8"); }
    else if (white) { gr.addColorStop(0, "#ffffff"); gr.addColorStop(1, "#e8edf7"); }
    else { gr.addColorStop(0, "#6a93df"); gr.addColorStop(1, "#4a78c8"); }
    ctx.fillStyle = gr;
    ctx.save();
    ctx.shadowColor = fright ? "rgba(70,110,200,0.85)" : "rgba(80,120,200,0.8)"; // bläuliches Leuchten, hebt sich vom Schnee ab
    ctx.shadowBlur = s * 0.45;
    ctx.fill();
    ctx.restore();
    ctx.strokeStyle = "rgba(55,78,130,0.6)";
    ctx.lineWidth = Math.max(1.2, s * 0.035);
    ctx.stroke();

    if (ready(g.imgGhost)) {
      circleImage(g.imgGhost, cx, hy, s * 0.41);
      ctx.strokeStyle = fright && !white ? "#2d4f94" : "#fff";
      ctx.lineWidth = Math.max(1.5, s * 0.04);
      ctx.beginPath(); ctx.arc(cx, hy, s * 0.41, 0, 7); ctx.stroke();
    } else {
      ctx.fillStyle = fright && !white ? "#fff" : "#232a3a";
      ctx.beginPath(); ctx.ellipse(cx - s * 0.17, hy - s * 0.02, s * 0.08, s * 0.12, 0, 0, 7); ctx.fill();
      ctx.beginPath(); ctx.ellipse(cx + s * 0.17, hy - s * 0.02, s * 0.08, s * 0.12, 0, 0, 7); ctx.fill();
      ctx.beginPath(); ctx.ellipse(cx, hy + s * 0.24, s * 0.07, fright ? s * 0.035 : s * 0.1, 0, 0, 7); ctx.fill();
    }
    if (gh.bubbleT > 0 && gh.bubble) {
      const by = hy - hr - s * 0.3, br = s * 0.24;
      ctx.globalAlpha = Math.min(1, gh.bubbleT * 4);
      ctx.fillStyle = gh.bubble === "!" ? "#c4584d" : "#f2c46b";
      ctx.beginPath(); ctx.arc(cx, by, br, 0, 7); ctx.fill();
      ctx.fillStyle = "#fff";
      ctx.font = "800 " + Math.round(br * 1.5) + "px Nunito, system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(gh.bubble, cx, by + br * 0.06);
    }
    ctx.globalAlpha = 1;
  }

  // Randanzeige: woher der Geist kommt, wenn er nicht im Bild ist
  function drawGhostHint() {
    const gh = g.ghost, [x, y] = pos(gh);
    const sx = (x + 0.5) * ts - g.camX, sy = (y + 0.5) * ts - g.camY, m = ts * 0.4;
    if (g.state !== "play" || (sx > -m && sx < W + m && sy > -m && sy < H + m)) return;
    const r = ts * 0.45, inset = r + 12, dx = sx - W / 2, dy = sy - H / 2;
    const t = Math.min((W / 2 - inset) / Math.abs(dx || 1e-6), (H / 2 - inset) / Math.abs(dy || 1e-6));
    const hx = W / 2 + dx * t, hy = H / 2 + dy * t, ang = Math.atan2(dy, dx);
    const near = gh.pdist < 12;
    const pulse = near && !reduced() ? 1 + 0.14 * Math.sin(g.t * 8) : 1;
    const fright = gh.fright > 0;
    ctx.save();
    ctx.translate(hx, hy);
    ctx.globalAlpha = near ? 1 : 0.7;
    ctx.scale(pulse, pulse);
    ctx.rotate(ang);
    ctx.fillStyle = near ? "#c4584d" : "#f4f7fb";
    ctx.shadowColor = "rgba(34,46,72,0.6)";
    ctx.shadowBlur = 6;
    ctx.beginPath();
    ctx.moveTo(r + 10, 0); ctx.lineTo(r - 1, -8); ctx.lineTo(r - 1, 8);
    ctx.fill();
    ctx.rotate(-ang);
    ctx.fillStyle = fright ? "#6a93df" : "#fff";
    ctx.beginPath(); ctx.arc(0, 0, r, 0, 7); ctx.fill();
    ctx.shadowBlur = 0;
    if (ready(g.imgGhost)) circleImage(g.imgGhost, 0, 0, r * 0.85);
    ctx.strokeStyle = near ? "#c4584d" : fright ? "#2d4f94" : "#7f93b8";
    ctx.lineWidth = 3;
    ctx.beginPath(); ctx.arc(0, 0, r, 0, 7); ctx.stroke();
    ctx.restore();
  }

  function drawPuffs() {
    for (const p of g.puffs) {
      const k = p.t / 0.6, cx = (p.x + 0.5) * ts, cy = (p.y + 0.5) * ts;
      ctx.globalAlpha = 1 - k;
      if (p.kind === "puff") {
        for (let i = 0; i < 6; i++) {
          const a = (i * Math.PI) / 3;
          ctx.fillStyle = "#e6ecf5";
          ctx.beginPath(); ctx.arc(cx + Math.cos(a) * ts * 0.5 * k, cy + Math.sin(a) * ts * 0.5 * k, ts * (0.12 + 0.12 * k), 0, 7); ctx.fill();
        }
      } else {
        for (let i = 0; i < 6; i++) {
          const a = (i * Math.PI) / 3 + 0.4;
          star(cx + Math.cos(a) * ts * 0.7 * k, cy + Math.sin(a) * ts * 0.7 * k, ts * 0.16);
        }
      }
      ctx.globalAlpha = 1;
    }
  }

  function drawSnow() {
    const m = reduced() ? 0 : 1;
    for (const pass of [0, 1]) { // erst zarte Schattenpunkte, damit Flocken auf hellem Boden sichtbar bleiben
      ctx.fillStyle = pass ? "rgba(255,255,255,0.8)" : "rgba(70,90,125,0.14)";
      ctx.beginPath();
      for (const f of g.flakes) {
        const x = (((f.x * W - g.camX * 0.04 * f.z + Math.sin(g.t * 0.8 + f.x * 9) * 6 * f.z * m) % W) + W) % W;
        const y = f.y * H;
        ctx.moveTo(x + f.r + (pass ? 0 : 1), y + (pass ? 0 : 1.5));
        ctx.arc(x + (pass ? 0 : 1), y + (pass ? 0 : 1.5), f.r, 0, 7);
      }
      ctx.fill();
    }
  }

  function drawConfetti() {
    for (const c of g.confetti) {
      ctx.save();
      ctx.translate(c.x * W, c.y * H);
      ctx.rotate(c.a);
      ctx.fillStyle = c.c;
      ctx.fillRect(-c.r, -c.r * 0.5, c.r * 2, c.r);
      ctx.restore();
    }
  }

  // ---------- öffentliche API ----------
  const Labyrinth = {
    start(game) {
      if (!dlg) build();
      stop();
      newGame(game);
      hideBanner();
      toast.classList.remove("show");
      if (!dlg.open) dlg.showModal();
      layout();
      updateHud();
      showOverlay(introCard());
      last = 0;
      raf = requestAnimationFrame(frame);
    },
  };
  window.Labyrinth = Labyrinth;
})();
