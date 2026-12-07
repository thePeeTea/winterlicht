// Cozy Ausmalbuch: Vollbild-Dialog zum Ausmalen von SVG- oder Rasterseiten (Füllen, Pinsel, Radierer, Zoom).
// Alles Inhaltliche kommt zur Laufzeit aus dem book-Objekt (siehe Malbuch.start).
(function () {
  "use strict";

  const PW = 1000, PH = 1300; // Seitenkoordinaten (viewBox)
  const SIZES = [14, 30, 56]; // Pinseldurchmesser S/M/L in Seitenkoordinaten
  const BRUSH_ALPHA = 0.65;
  const MAX_UNDO = 60;
  const TAP_SLOP = 8;
  const MAX_ZOOM = 6;
  const WHITE = "#ffffff";
  const PALETTE = [
    ["#ffffff", "Weiß"], ["#2b2420", "Schwarz"], ["#b9b4ae", "Grau"], ["#e8d3a9", "Sand"],
    ["#ffd6d6", "Zartrosa"], ["#f5c6e0", "Bonbonrosa"], ["#ffc9a8", "Pfirsich"], ["#f08a4b", "Orange"],
    ["#ffe5a3", "Butter"], ["#e8b04b", "Gold"], ["#d5ecb8", "Pistazie"], ["#bfe6e0", "Mint"],
    ["#2f6b4a", "Tannengrün"], ["#c0352b", "Weihnachtsrot"], ["#c9dcf5", "Zartblau"], ["#8ec9ee", "Himmelblau"],
    ["#3f8fc4", "Meerblau"], ["#1f2f5a", "Nachtblau"], ["#dcccf0", "Flieder"], ["#8a5a3b", "Holzbraun"],
    ["#fbe0cf", "Haut hell"], ["#f2c6a0", "Haut warm"], ["#f0b5a5", "Haut rosig"], ["#d9a47c", "Haut mittel"],
    ["#a86f4b", "Haut gebräunt"], ["#6b4430", "Haut dunkel"], ["#c9a45c", "Dunkelblond"], ["#9a6b3f", "Hellbraun"],
    ["#4a2f20", "Dunkelbraun"], ["#1f1b1a", "Haar schwarz"], ["#9a9a9a", "Haar grau"],
  ];
  const reduced = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const LINE_LUM = 140; // Rastermodus: dunkler = Linie
  const MIN_AREA = 30; // kleinere Gebiete zählen als Linie
  const COUNT_AREA = 400; // erst ab dieser Größe muss eine Fläche für „fertig“ gefüllt sein
  const SVGNS = "http://www.w3.org/2000/svg";

  let dlg = null, ui = {}, book = null, storeKey = "malbuch", cur = null;
  const st = { tool: "fill", size: 1, clip: true, color: "#ffd6d6" };
  const view = { s: 1, x: 0, y: 0 };
  let pw = PW, ph = PH, loadToken = 0, lastLabel = null; // aktuelle Seitengröße (Seitenkoordinaten)
  let stageW = 0, stageH = 0, sheetW = 0, sheetH = 0, pxs = 2, uid = 0;
  const pointers = new Map();
  let g = null, stroke = null, pinch = null, panId = null, lastTap = null;
  let saveTimer = 0, toastTimer = 0;
  const hitCtx = document.createElement("canvas").getContext("2d");

  // ---------- Hilfsfunktionen ----------
  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  function svgEl(tag, attrs) {
    const e = document.createElementNS(SVGNS, tag);
    for (const k in attrs) e.setAttribute(k, attrs[k]);
    return e;
  }
  function button(cls, text, label, onClick) {
    const b = el("button", cls, text);
    b.type = "button";
    if (label) b.setAttribute("aria-label", label);
    b.addEventListener("click", onClick);
    return b;
  }
  const lsGet = (k) => { try { return localStorage.getItem(k); } catch (e) { return null; } };
  const lsSet = (k, v) => { try { localStorage.setItem(k, v); return true; } catch (e) { return false; } };
  const lsDel = (k) => { try { localStorage.removeItem(k); } catch (e) { /* ohne Speicher weiter */ } };
  const isWhite = (c) => c === "#fff" || c === WHITE;
  const hexRgb = (h) => {
    const m = h.replace("#", "");
    const f = m.length === 3 ? m.replace(/./g, "$&$&") : m;
    return [0, 2, 4].map((i) => parseInt(f.slice(i, i + 2), 16) || 0);
  };

  // ---------- SVG einlesen ----------
  function cleanNode(n) {
    for (const a of [...n.attributes]) {
      const name = a.name.toLowerCase();
      const bad = name.startsWith("on")
        || ((name === "href" || name === "xlink:href") && !a.value.trim().startsWith("#"))
        || (name === "style" && /url\(\s*['"]?(?!#)/i.test(a.value));
      if (bad) n.removeAttribute(a.name);
    }
  }

  function parseSvg(src) {
    const doc = new DOMParser().parseFromString(src || "", "image/svg+xml");
    const root = doc.documentElement;
    if (!root || root.localName !== "svg" || doc.querySelector("parsererror")) return null;
    root.querySelectorAll("script, foreignObject, style, image, iframe").forEach((n) => n.remove());
    cleanNode(root);
    root.querySelectorAll("*").forEach(cleanNode);
    return root;
  }

  function shapePath(n) {
    const num = (a) => parseFloat(n.getAttribute(a)) || 0;
    const p = new Path2D();
    switch (n.localName) {
      case "path": return new Path2D(n.getAttribute("d") || "");
      case "circle": p.arc(num("cx"), num("cy"), num("r"), 0, Math.PI * 2); break;
      case "ellipse": p.ellipse(num("cx"), num("cy"), num("rx"), num("ry"), 0, 0, Math.PI * 2); break;
      case "rect": {
        const rx = num("rx") || num("ry");
        if (rx && p.roundRect) p.roundRect(num("x"), num("y"), num("width"), num("height"), rx);
        else p.rect(num("x"), num("y"), num("width"), num("height"));
        break;
      }
      case "polygon": {
        const v = (n.getAttribute("points") || "").match(/-?\d*\.?\d+(?:e-?\d+)?/gi) || [];
        for (let i = 0; i + 1 < v.length; i += 2) (i ? p.lineTo : p.moveTo).call(p, +v[i], +v[i + 1]);
        p.closePath();
        break;
      }
    }
    return p;
  }

  // Summe aller transform-Attribute vom Element bis zur Wurzel
  function totalMatrix(n, root) {
    let m = new DOMMatrix();
    for (; n && n !== root; n = n.parentNode) {
      const list = n.transform && n.transform.baseVal;
      if (list && list.numberOfItems) {
        const c = list.consolidate().matrix;
        m = new DOMMatrix([c.a, c.b, c.c, c.d, c.e, c.f]).multiply(m);
      }
    }
    return m;
  }

  function makeRegion(n, root) {
    const m = totalMatrix(n, root);
    const path = new Path2D();
    path.addPath(shapePath(n), m);
    const color = (n.getAttribute("fill") || WHITE).toLowerCase();
    return { id: n.getAttribute("data-r"), el: n, path, m, color, rule: n.getAttribute("fill-rule") === "evenodd" ? "evenodd" : "nonzero", anim: null };
  }

  function buildLines(root) {
    const lines = root.cloneNode(true);
    lines.querySelectorAll("[data-r]").forEach((n) => n.removeAttribute("data-r"));
    [lines, ...lines.querySelectorAll("*")].forEach((n) => {
      n.setAttribute("fill", "none");
      if (n.style) n.style.removeProperty("fill");
    });
    return lines;
  }

  function prepareSvg(svg, cls) {
    svg.removeAttribute("width");
    svg.removeAttribute("height");
    svg.setAttribute("class", cls);
    svg.setAttribute("viewBox", `0 0 ${PW} ${PH}`);
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("focusable", "false");
    return svg;
  }

  // ---------- Seiten laden ----------
  const newPage = (i, extra) => Object.assign({ i, undo: [], redo: [], dirty: false, celebrated: false, hasPaint: false }, extra);

  function loadPage(i) {
    flush();
    discardStroke();
    cur = null;
    const token = ++loadToken;
    const src = book.pages[i];
    ui.title.textContent = src.title || "";
    if (src.image) loadRaster(i, src, token);
    else loadSvg(i, src);
  }

  function loadSvg(i, src) {
    const root = parseSvg(src.svg);
    if (!root) { showToast("Diese Seite kann nicht geladen werden."); return; }
    const lines = prepareSvg(buildLines(root), "mb-layer mb-lines");
    const fills = prepareSvg(root, "mb-layer mb-fills");
    fills.querySelectorAll("[data-lines]").forEach((n) => n.remove());
    const regions = [...fills.querySelectorAll("[data-r]")].map((n) => makeRegion(n, fills));
    pw = PW;
    ph = PH;
    ui.sheet.replaceChildren(fills, ui.cv, ui.sv, lines);
    cur = newPage(i, { kind: "svg", fills, lines, regions });
    openPage();
  }

  function openPage() {
    fit();
    setupCanvases();
    restore();
    resetView();
    syncUi();
  }

  function setupCanvases() {
    const raster = cur.kind === "raster";
    pxs = raster ? (pw > 1500 ? 1 : 2) : Math.min(2, Math.max(1.5, window.devicePixelRatio || 1));
    for (const c of [ui.cv, ui.sv, ui.bk]) { c.width = Math.round(pw * pxs); c.height = Math.round(ph * pxs); }
    if (!raster) return;
    ui.fc.width = pw;
    ui.fc.height = ph;
    ui.lc.width = pw;
    ui.lc.height = ph;
    initRasterLayers();
  }

  // ---------- Rastermodus: Gebiete aus einem Linienbild ----------
  function loadRaster(i, src, token) {
    ui.sheet.replaceChildren();
    ui.loading.hidden = false;
    const img = new Image();
    img.onerror = () => {
      if (token !== loadToken) return;
      ui.loading.hidden = true;
      showToast("Diese Seite kann nicht geladen werden.");
    };
    img.onload = () => setTimeout(() => { // kurz warten, damit der Lade-Hinweis erscheint
      if (token !== loadToken) return;
      buildRaster(i, img);
      ui.loading.hidden = true;
    }, 30);
    img.src = src.image;
  }

  function buildRaster(i, img) {
    const w = img.naturalWidth, h = img.naturalHeight;
    const t = el("canvas");
    t.width = w;
    t.height = h;
    const tc = t.getContext("2d", { willReadFrequently: true });
    tc.fillStyle = "#fff";
    tc.fillRect(0, 0, w, h);
    tc.drawImage(img, 0, 0);
    const t0 = performance.now();
    const { lab, regions } = labelRegions(tc.getImageData(0, 0, w, h).data, w, h);
    const live = regions.filter(Boolean);
    lastLabel = { ms: Math.round(performance.now() - t0), regions: live.length, w, h };
    pw = w;
    ph = h;
    ui.sheet.replaceChildren(ui.fc, ui.cv, ui.sv, ui.lc);
    cur = newPage(i, { kind: "raster", w, h, lab, byId: regions, regions: live, sig: `r${w}x${h}n${live.length}` });
    openPage();
  }

  // Zusammenhängende helle Gebiete (4er-Nachbarschaft), iterativ per Scanline-Füllung
  function labelRegions(px, w, h) {
    const n = w * h, lab = new Int32Array(n), regions = [], stack = [];
    for (let i = 0; i < n; i++) {
      const o = i * 4;
      lab[i] = px[o] * 0.299 + px[o + 1] * 0.587 + px[o + 2] * 0.114 < LINE_LUM ? -1 : -2;
    }
    for (let s = 0; s < n; s++) {
      if (lab[s] !== -2) continue;
      const r = { id: regions.length, area: 0, bbox: [w, h, 0, 0], color: WHITE, anim: null };
      stack.push(s);
      while (stack.length) fillSpan(stack, lab, w, h, r);
      regions.push(r);
    }
    dropTiny(regions, lab, w);
    return { lab, regions };
  }

  function fillSpan(stack, lab, w, h, r) {
    const p = stack.pop();
    if (lab[p] !== -2) return;
    const y = (p / w) | 0, row = y * w;
    let xl = p - row, xr = xl;
    while (xl > 0 && lab[row + xl - 1] === -2) xl--;
    while (xr < w - 1 && lab[row + xr + 1] === -2) xr++;
    for (let x = xl; x <= xr; x++) lab[row + x] = r.id;
    r.area += xr - xl + 1;
    r.bbox = [Math.min(r.bbox[0], xl), Math.min(r.bbox[1], y), Math.max(r.bbox[2], xr), Math.max(r.bbox[3], y)];
    for (let d = -1; d <= 1; d += 2) {
      const ny = y + d;
      if (ny < 0 || ny >= h) continue;
      let open = false;
      for (let x = xl; x <= xr; x++) {
        if (lab[ny * w + x] === -2) { if (!open) stack.push(ny * w + x); open = true; } else open = false;
      }
    }
  }

  function dropTiny(regions, lab, w) {
    for (let k = 0; k < regions.length; k++) {
      const r = regions[k];
      if (r.area >= MIN_AREA) { r.count = r.area >= COUNT_AREA; continue; }
      for (let y = r.bbox[1]; y <= r.bbox[3]; y++) for (let x = r.bbox[0]; x <= r.bbox[2]; x++) if (lab[y * w + x] === r.id) lab[y * w + x] = -1;
      regions[k] = null;
    }
  }

  function initRasterLayers() {
    const f = ui.fc.getContext("2d");
    f.fillStyle = "#fff";
    f.fillRect(0, 0, ui.fc.width, ui.fc.height);
    const { w, h, lab } = cur;
    const lc = ui.lc.getContext("2d");
    const img = lc.createImageData(w, h), d = img.data;
    for (let i = 0; i < w * h; i++) {
      if (lab[i] >= 0) continue;
      d[i * 4] = 43; d[i * 4 + 1] = 36; d[i * 4 + 2] = 32; d[i * 4 + 3] = 255;
    }
    lc.putImageData(img, 0, 0);
  }

  // Maske einer Region als Canvas (Bounding-Box-Fenster). bleed: angrenzende Linienpixel mitfärben, das vermeidet helle Säume
  function maskCanvas(r, color, bleed) {
    const { w, h, lab } = cur;
    const x0 = Math.max(0, r.bbox[0] - 1), y0 = Math.max(0, r.bbox[1] - 1);
    const x1 = Math.min(w - 1, r.bbox[2] + 1), y1 = Math.min(h - 1, r.bbox[3] + 1);
    const mw = x1 - x0 + 1, mh = y1 - y0 + 1;
    const c = el("canvas");
    c.width = mw;
    c.height = mh;
    c.ox = x0;
    c.oy = y0;
    const cx = c.getContext("2d");
    const img = cx.createImageData(mw, mh), d = img.data;
    const [R, G, B] = hexRgb(color);
    const id = r.id;
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const i = y * w + x, l = lab[i];
      const hit = l === id || (bleed && l < 0 && ((x > 0 && lab[i - 1] === id) || (x < w - 1 && lab[i + 1] === id) || (y > 0 && lab[i - w] === id) || (y < h - 1 && lab[i + w] === id)));
      if (!hit) continue;
      const o = ((y - y0) * mw + (x - x0)) * 4;
      d[o] = R; d[o + 1] = G; d[o + 2] = B; d[o + 3] = 255;
    }
    cx.putImageData(img, 0, 0);
    return c;
  }

  function paintRegion(r, color) {
    const m = maskCanvas(r, color, !isWhite(color));
    ui.fc.getContext("2d").drawImage(m, m.ox, m.oy);
  }

  // Weicher Kreis-Reveal: die Region-Maske wird mit wachsendem Kreis-Clip aufgetragen
  function revealRaster(r, color, pt) {
    const m = maskCanvas(r, color, true);
    const c = ui.fc.getContext("2d");
    const R = Math.hypot(Math.max(pt.x - r.bbox[0], r.bbox[2] - pt.x), Math.max(pt.y - r.bbox[1], r.bbox[3] - pt.y)) + 4;
    const t0 = performance.now(), dur = 520;
    let raf = 0, timer = 0, over = false;
    const done = () => {
      if (over) return;
      over = true;
      cancelAnimationFrame(raf);
      clearTimeout(timer);
      r.anim = null;
      c.drawImage(m, m.ox, m.oy);
    };
    const step = (now) => {
      if (over) return;
      const k = Math.min(1, ((now || performance.now()) - t0) / dur);
      c.save();
      c.beginPath();
      c.arc(pt.x, pt.y, R * (1 - Math.pow(1 - k, 3)), 0, Math.PI * 2);
      c.clip();
      c.drawImage(m, m.ox, m.oy);
      c.restore();
      if (k < 1) raf = requestAnimationFrame(step); else done();
    };
    r.anim = done;
    timer = setTimeout(done, dur + 200);
    step(t0);
  }

  // Region unter dem Punkt; auf einer Linie die nächste Region im Umkreis
  function rasterAt(p) {
    const { w, h, lab, byId } = cur;
    const x = Math.floor(p.x), y = Math.floor(p.y);
    if (x < 0 || y < 0 || x >= w || y >= h) return null;
    if (lab[y * w + x] >= 0) return byId[lab[y * w + x]];
    const R = 6;
    let best = -1, bd = R * R + 1;
    for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) {
      const xx = x + dx, yy = y + dy;
      if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
      const l = lab[yy * w + xx], d = dx * dx + dy * dy;
      if (l >= 0 && d < bd) { bd = d; best = l; }
    }
    return best >= 0 ? byId[best] : null;
  }

  const key = (i) => `${storeKey}-${i}`;

  function restore() {
    const page = cur;
    let data = null;
    try { data = JSON.parse(lsGet(key(cur.i)) || "null"); } catch (e) { data = null; }
    if (!data || (cur.sig && data.s !== cur.sig)) return;
    for (const r of page.regions) {
      const c = data.f && data.f[r.id];
      if (c) setFill(r, c, true);
    }
    page.celebrated = !!data.c;
    if (!data.p) return;
    const img = new Image();
    img.onload = () => {
      if (cur !== page) return;
      ui.cv.getContext("2d").drawImage(img, 0, 0, ui.cv.width, ui.cv.height);
      page.hasPaint = true;
    };
    img.src = data.p;
  }

  // ---------- Speichern ----------
  function markDirty() {
    if (!cur) return;
    cur.dirty = true;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(flush, 800);
  }

  function pngData() {
    if (!cur.hasPaint) return "";
    let p = ui.cv.toDataURL("image/png");
    if (p.length > 2500000) { // zu groß für den Speicher: halbe Auflösung
      const h = el("canvas");
      h.width = ui.cv.width / 2;
      h.height = ui.cv.height / 2;
      h.getContext("2d").drawImage(ui.cv, 0, 0, h.width, h.height);
      p = h.toDataURL("image/png");
    }
    return p;
  }

  function flush() {
    clearTimeout(saveTimer);
    if (!cur || !cur.dirty) return;
    cur.dirty = false;
    try {
      const f = {};
      cur.regions.forEach((r) => { if (!isWhite(r.color)) f[r.id] = r.color; });
      const base = { f, c: cur.celebrated ? 1 : 0, s: cur.sig };
      if (!lsSet(key(cur.i), JSON.stringify({ ...base, p: pngData() }))) lsSet(key(cur.i), JSON.stringify({ ...base, p: "" }));
    } catch (e) { /* Speichern ist nur ein Bonus */ }
  }

  function resetPage() {
    if (!cur) return;
    if (!confirm("Diese Seite wirklich zurücksetzen? Alle Farben dieser Seite gehen verloren.")) return;
    discardStroke();
    cur.regions.forEach((r) => { finishAnim(r); r.color = WHITE; if (r.el) r.el.setAttribute("fill", WHITE); });
    if (cur.kind === "raster") initRasterLayers();
    ui.cv.getContext("2d").clearRect(0, 0, ui.cv.width, ui.cv.height);
    Object.assign(cur, { undo: [], redo: [], hasPaint: false, celebrated: false, dirty: false });
    lsDel(key(cur.i));
    syncUi();
  }

  // ---------- Ansicht: Zoom & Verschieben ----------
  function fit() {
    stageW = ui.stage.clientWidth;
    stageH = ui.stage.clientHeight;
    if (!stageW || !stageH) return;
    sheetW = Math.min(stageW - 28, (stageH - 28) * pw / ph);
    sheetH = sheetW * ph / pw;
    ui.sheet.style.width = sheetW + "px";
    ui.sheet.style.height = sheetH + "px";
    setView(view.s, view.x, view.y);
  }

  function setView(s, x, y) {
    const sw = sheetW * s, sh = sheetH * s;
    view.s = s;
    view.x = sw <= stageW ? (stageW - sw) / 2 : clamp(x, stageW - sw, 0);
    view.y = sh <= stageH ? (stageH - sh) / 2 : clamp(y, stageH - sh, 0);
    ui.sheet.style.transform = `translate(${view.x}px, ${view.y}px) scale(${s})`;
  }

  function resetView() { setView(1, 0, 0); }

  function zoomAt(px, py, s2, animate) {
    s2 = clamp(s2, 1, MAX_ZOOM);
    const k = s2 / view.s;
    if (animate && !reduced()) {
      ui.sheet.classList.add("anim");
      setTimeout(() => ui.sheet.classList.remove("anim"), 300);
    }
    setView(s2, px - (px - view.x) * k, py - (py - view.y) * k);
  }

  function toPage(cx, cy) {
    const r = ui.stage.getBoundingClientRect();
    return { x: (cx - r.left - view.x) / (sheetW * view.s) * pw, y: (cy - r.top - view.y) / (sheetH * view.s) * ph };
  }

  function regionAt(p) {
    if (cur.kind === "raster") return rasterAt(p);
    const rs = cur.regions;
    for (let i = rs.length - 1; i >= 0; i--) if (hitCtx.isPointInPath(rs[i].path, p.x, p.y, rs[i].rule)) return rs[i];
    hitCtx.lineWidth = 10;
    for (let i = rs.length - 1; i >= 0; i--) if (hitCtx.isPointInStroke(rs[i].path, p.x, p.y)) return rs[i];
    return null;
  }

  // ---------- Füllen ----------
  function finishAnim(r) { if (r.anim) r.anim(); }

  function setFill(r, color, instant, pt) {
    finishAnim(r);
    r.color = color;
    if (cur.kind === "raster") {
      if (instant || reduced() || !pt) paintRegion(r, color); else revealRaster(r, color, pt);
      return;
    }
    if (instant || reduced() || !pt) { r.el.setAttribute("fill", color); return; }
    reveal(r, color, pt);
  }

  // Weicher Kreis-Reveal vom Tippunkt aus über eine temporäre Kopie der Fläche
  function reveal(r, color, pt) {
    const id = "mb-clip-" + (++uid);
    const q = r.m.inverse().transformPoint(new DOMPoint(pt.x, pt.y));
    const circle = svgEl("circle", { cx: q.x, cy: q.y, r: 0 });
    const clip = svgEl("clipPath", { id, "data-tmp": "1" });
    clip.appendChild(circle);
    const copy = r.el.cloneNode(false);
    copy.removeAttribute("data-r");
    copy.setAttribute("data-tmp", "1");
    copy.setAttribute("fill", color);
    copy.setAttribute("stroke", "none");
    copy.setAttribute("clip-path", `url(#${id})`);
    cur.fills.appendChild(clip);
    r.el.after(copy);
    let timer = 0;
    const done = () => {
      clearTimeout(timer);
      r.anim = null;
      r.el.setAttribute("fill", r.color);
      copy.remove();
      clip.remove();
    };
    r.anim = done;
    timer = setTimeout(done, 560);
    try { circle.animate([{ r: "0px" }, { r: "3000px" }], { duration: 520, easing: "cubic-bezier(.2,.7,.3,1)", fill: "forwards" }); } catch (e) { done(); }
  }

  function doFill(p) {
    const r = regionAt(p);
    if (!r) return null;
    const color = st.tool === "eraser" ? WHITE : st.color;
    if (r.color === color || (isWhite(r.color) && isWhite(color))) return null;
    const entry = { k: "f", r, from: r.color, to: color };
    setFill(r, color, false, p);
    pushUndo(entry);
    if (!isWhite(color)) checkDone();
    return entry;
  }

  // ---------- Rückgängig / Wiederholen ----------
  function pushUndo(e) {
    cur.undo.push(e);
    if (cur.undo.length > MAX_UNDO) cur.undo.shift();
    cur.redo.length = 0;
    markDirty();
    syncUi();
  }

  function applyEntry(e, back) {
    if (e.k === "f") setFill(e.r, back ? e.from : e.to, true);
    else ui.cv.getContext("2d").putImageData(back ? e.before : e.after, e.x, e.y);
  }

  function undo() {
    const e = cur && cur.undo.pop();
    if (!e) return;
    applyEntry(e, true);
    cur.redo.push(e);
    markDirty();
    syncUi();
  }

  function redo() {
    const e = cur && cur.redo.pop();
    if (!e) return;
    applyEntry(e, false);
    cur.undo.push(e);
    markDirty();
    syncUi();
  }

  // ---------- Pinsel ----------
  const stampCache = new Map();

  function makeStamp(rgb) {
    const n = 64;
    const c = el("canvas");
    c.width = c.height = n;
    const cx = c.getContext("2d");
    const img = cx.createImageData(n, n);
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const d = Math.hypot(x - 31.5, y - 31.5) / 32;
      if (d >= 1) continue;
      const edge = d < 0.55 ? 1 : 1 - (d - 0.55) / 0.45;
      const grain = Math.random() < 0.38 ? 0.1 : 0.55 + 0.45 * Math.random();
      const i = (y * n + x) * 4;
      img.data[i] = rgb[0]; img.data[i + 1] = rgb[1]; img.data[i + 2] = rgb[2];
      img.data[i + 3] = 255 * edge * edge * grain;
    }
    cx.putImageData(img, 0, 0);
    return c;
  }

  function stampsFor(color) {
    if (!stampCache.has(color)) {
      if (stampCache.size > 40) stampCache.clear();
      const rgb = hexRgb(color);
      stampCache.set(color, [0, 1, 2, 3].map(() => makeStamp(rgb)));
    }
    return stampCache.get(color);
  }

  function beginStroke(p) {
    const erase = st.tool === "eraser";
    const s = { erase, size: SIZES[st.size] * pw / PW, last: p, carry: 0, bb: [p.x, p.y, p.x, p.y], stamps: erase ? null : stampsFor(st.color) };
    if (erase) {
      const b = ui.bk.getContext("2d");
      b.clearRect(0, 0, ui.bk.width, ui.bk.height);
      b.drawImage(ui.cv, 0, 0);
      s.ctx = ui.cv.getContext("2d");
    } else {
      s.ctx = ui.sv.getContext("2d");
      s.ctx.save();
      s.ctx.setTransform(pxs, 0, 0, pxs, 0, 0);
      const r = st.clip ? regionAt(p) : null;
      if (r && cur.kind === "raster") s.mask = maskCanvas(r, "#000", true);
      else if (r) {
        s.ctx.clip(r.path, r.rule);
        s.above = cur.regions.slice(cur.regions.indexOf(r) + 1);
      }
    }
    stroke = s;
    drawSegment(p, p);
  }

  function drawSegment(a, b) {
    const s = stroke, c = s.ctx;
    s.bb = [Math.min(s.bb[0], b.x), Math.min(s.bb[1], b.y), Math.max(s.bb[2], b.x), Math.max(s.bb[3], b.y)];
    if (s.erase) {
      c.save();
      c.setTransform(pxs, 0, 0, pxs, 0, 0);
      c.globalCompositeOperation = "destination-out";
      c.lineCap = c.lineJoin = "round";
      c.lineWidth = s.size;
      c.beginPath();
      c.moveTo(a.x, a.y);
      c.lineTo(b.x + 0.01, b.y);
      c.stroke();
      c.restore();
      return;
    }
    const step = Math.max(1.5, s.size * 0.12);
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (len === 0) { stamp(c, s, a.x, a.y); trim(c, s, a, b); return; }
    let d = step - s.carry;
    for (; d <= len; d += step) stamp(c, s, a.x + (b.x - a.x) * d / len, a.y + (b.y - a.y) * d / len);
    s.carry = len - (d - step);
    trim(c, s, a, b);
  }

  function trim(c, s, a, b) {
    if (s.above) cutAbove(c, s, a, b);
    if (s.mask) cutMask(c, s, a, b);
  }

  // Rastermodus: Strich auf die Startregion begrenzen (nur im Fenster des letzten Segments)
  function cutMask(c, s, a, b) {
    const pad = s.size / 2 + 4;
    c.save();
    c.beginPath();
    c.rect(Math.min(a.x, b.x) - pad, Math.min(a.y, b.y) - pad, Math.abs(a.x - b.x) + 2 * pad, Math.abs(a.y - b.y) + 2 * pad);
    c.clip();
    c.globalCompositeOperation = "destination-in";
    c.imageSmoothingEnabled = false;
    c.drawImage(s.mask, s.mask.ox, s.mask.oy);
    c.restore();
  }

  // Flächen, die über der Startfläche liegen, bleiben frei: dort wird die Farbe gleich wieder entfernt
  function cutAbove(c, s, a, b) {
    const pad = s.size / 2 + 4;
    c.save();
    c.beginPath();
    c.rect(Math.min(a.x, b.x) - pad, Math.min(a.y, b.y) - pad, Math.abs(a.x - b.x) + 2 * pad, Math.abs(a.y - b.y) + 2 * pad);
    c.clip();
    c.globalCompositeOperation = "destination-out";
    for (const r of s.above) c.fill(r.path, r.rule);
    c.restore();
  }

  function stamp(c, s, x, y) {
    const j = s.size * 0.05;
    c.save();
    c.translate(x + (Math.random() - 0.5) * j, y + (Math.random() - 0.5) * j);
    c.rotate(Math.random() * Math.PI * 2);
    c.globalAlpha = 0.5;
    c.drawImage(s.stamps[Math.floor(Math.random() * 4)], -s.size / 2, -s.size / 2, s.size, s.size);
    c.restore();
  }

  function moveStroke(e) {
    const events = e.getCoalescedEvents ? e.getCoalescedEvents() : [];
    for (const ev of events.length ? events : [e]) {
      const p = toPage(ev.clientX, ev.clientY);
      drawSegment(stroke.last, p);
      stroke.last = p;
    }
  }

  function strokeRect() {
    const pad = stroke.size / 2 + 4;
    const x0 = clamp(Math.floor((stroke.bb[0] - pad) * pxs), 0, ui.cv.width);
    const y0 = clamp(Math.floor((stroke.bb[1] - pad) * pxs), 0, ui.cv.height);
    const x1 = clamp(Math.ceil((stroke.bb[2] + pad) * pxs), 0, ui.cv.width);
    const y1 = clamp(Math.ceil((stroke.bb[3] + pad) * pxs), 0, ui.cv.height);
    return { x: x0, y: y0, w: Math.max(1, x1 - x0), h: Math.max(1, y1 - y0) };
  }

  function clearStrokeLayer() {
    const c = ui.sv.getContext("2d");
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, ui.sv.width, ui.sv.height);
  }

  function finishStroke() {
    const s = stroke, r = strokeRect();
    stroke = null;
    const main = ui.cv.getContext("2d");
    let before;
    if (s.erase) {
      before = ui.bk.getContext("2d").getImageData(r.x, r.y, r.w, r.h);
    } else {
      before = main.getImageData(r.x, r.y, r.w, r.h);
      s.ctx.restore();
      main.save();
      main.globalAlpha = BRUSH_ALPHA;
      main.drawImage(ui.sv, 0, 0);
      main.restore();
      clearStrokeLayer();
    }
    cur.hasPaint = true;
    const entry = { k: "p", x: r.x, y: r.y, before, after: main.getImageData(r.x, r.y, r.w, r.h) };
    pushUndo(entry);
    return entry;
  }

  function discardStroke() {
    if (!stroke) return;
    if (stroke.erase) {
      const main = ui.cv.getContext("2d");
      main.clearRect(0, 0, ui.cv.width, ui.cv.height);
      main.drawImage(ui.bk, 0, 0);
    } else {
      stroke.ctx.restore();
      clearStrokeLayer();
    }
    stroke = null;
  }

  // ---------- Eingabe ----------
  const firstTwo = () => [...pointers.values()].slice(0, 2);

  function beginGesture(e) {
    g = { id: e.pointerId, x0: e.clientX, y0: e.clientY, moved: false, multi: false, dbl: false };
    const near = lastTap && lastTap.tool === st.tool && e.timeStamp - lastTap.t < 320 && Math.hypot(e.clientX - lastTap.x, e.clientY - lastTap.y) < 30;
    if (near) {
      g.dbl = true;
      if (lastTap.entry && cur.undo[cur.undo.length - 1] === lastTap.entry && lastTap.entry.k === "p") undo();
      return;
    }
    if (st.tool !== "fill") beginStroke(toPage(e.clientX, e.clientY));
  }

  function beginPinch() {
    discardStroke();
    if (g) g.multi = true;
    pinch = null;
    const [a, b] = firstTwo();
    const r = ui.stage.getBoundingClientRect();
    pinch = { d0: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)), mx: (a.x + b.x) / 2 - r.left, my: (a.y + b.y) / 2 - r.top, s: view.s, x: view.x, y: view.y };
  }

  function updatePinch() {
    const [a, b] = firstTwo();
    const r = ui.stage.getBoundingClientRect();
    const mx = (a.x + b.x) / 2 - r.left, my = (a.y + b.y) / 2 - r.top;
    const s = clamp(pinch.s * Math.hypot(a.x - b.x, a.y - b.y) / pinch.d0, 1, MAX_ZOOM);
    const k = s / pinch.s;
    setView(s, mx - (pinch.mx - pinch.x) * k, my - (pinch.my - pinch.y) * k);
  }

  function capture(e) {
    try { ui.stage.setPointerCapture(e.pointerId); } catch (err) { /* ohne Capture weiter */ }
  }

  function onDown(e) {
    if (e.pointerType === "mouse" && e.button !== 0) {
      panId = e.pointerId;
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, vx: view.x, vy: view.y });
      capture(e);
      return;
    }
    if (!cur) return;
    hideHint();
    capture(e);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 1) beginGesture(e);
    else if (pointers.size === 2) beginPinch();
  }

  function onMove(e) {
    const p = pointers.get(e.pointerId);
    if (!p) return;
    if (panId === e.pointerId) {
      const o = pointers.get(panId);
      setView(view.s, o.vx + e.clientX - o.x, o.vy + e.clientY - o.y);
      return;
    }
    p.x = e.clientX;
    p.y = e.clientY;
    if (pointers.size >= 2) { if (pinch) updatePinch(); return; }
    if (!g || g.multi || e.pointerId !== g.id) return;
    if (Math.hypot(e.clientX - g.x0, e.clientY - g.y0) >= TAP_SLOP) g.moved = true;
    if (stroke) moveStroke(e);
  }

  function endTap(e) {
    const p = toPage(e.clientX, e.clientY);
    if (g.dbl) {
      lastTap = null;
      const r = ui.stage.getBoundingClientRect();
      zoomAt(e.clientX - r.left, e.clientY - r.top, view.s > 1.05 ? 1 : 2, true);
      return;
    }
    let entry = null;
    if (st.tool === "fill") entry = doFill(p);
    else if (st.tool === "eraser") {
      discardStroke(); // ein Tippen ist kein Strich: es entfernt nur die Farbe der Fläche
      entry = doFill(p);
    }
    lastTap = { t: e.timeStamp, x: e.clientX, y: e.clientY, entry, tool: st.tool };
  }

  function onUp(e) {
    const mine = g && e.pointerId === g.id && !g.multi && e.type === "pointerup";
    pointers.delete(e.pointerId);
    if (panId === e.pointerId) panId = null;
    if (mine) {
      const tap = !g.moved;
      if (stroke && tap && stroke.erase) endTap(e);
      else if (stroke && tap) { // Punkt mit Pinsel: gilt als Strich, Doppeltipp macht ihn rückgängig
        const entry = finishStroke();
        lastTap = { t: e.timeStamp, x: e.clientX, y: e.clientY, entry, tool: st.tool };
      } else if (stroke) {
        finishStroke();
        lastTap = null;
      } else if (tap) endTap(e);
    } else if (g && e.pointerId === g.id) {
      discardStroke();
    }
    if (pointers.size < 2) pinch = null;
    if (!pointers.size) g = null;
  }

  function onWheel(e) {
    e.preventDefault();
    const r = ui.stage.getBoundingClientRect();
    const k = Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015));
    zoomAt(e.clientX - r.left, e.clientY - r.top, view.s * k, false);
  }

  // ---------- Fertig-Moment ----------
  function checkDone() {
    if (cur.celebrated || !cur.regions.length || cur.regions.some((r) => r.count !== false && isWhite(r.color))) return;
    cur.celebrated = true;
    markDirty();
    showToast("Wunderschön! 💛 Mit „Bild speichern“ kannst du es behalten.", 5200);
    if (reduced()) return;
    for (let i = 0; i < 26; i++) {
      const s = el("span", "mb-spark", ["✨", "💛", "⭐", "✨"][i % 4]);
      s.style.left = 8 + Math.random() * 84 + "%";
      s.style.setProperty("--dx", (Math.random() - 0.5) * 80 + "px");
      s.style.animationDelay = Math.random() * 0.9 + "s";
      s.style.fontSize = 16 + Math.random() * 18 + "px";
      ui.stage.appendChild(s);
      setTimeout(() => s.remove(), 3600);
    }
  }

  function showToast(text, ms) {
    ui.toast.textContent = text;
    ui.toast.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => ui.toast.classList.remove("show"), ms || 2600);
  }

  function hideHint() {
    if (ui.hint && !ui.hint.hidden) { ui.hint.hidden = true; }
  }

  // ---------- Bild speichern ----------
  function drawSvg(x, svg, W, H) {
    const c = svg.cloneNode(true);
    c.querySelectorAll("[data-tmp]").forEach((n) => n.remove());
    c.setAttribute("width", W);
    c.setAttribute("height", H);
    const url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(c)], { type: "image/svg+xml;charset=utf-8" }));
    return new Promise((res, rej) => {
      const img = new Image();
      img.onload = () => { x.drawImage(img, 0, 0, W, H); URL.revokeObjectURL(url); res(); };
      img.onerror = () => { URL.revokeObjectURL(url); rej(new Error("svg")); };
      img.src = url;
    });
  }

  async function renderExport() {
    const W = 1500, H = cur.kind === "raster" ? Math.round(1500 * ph / pw) : 1950;
    const c = el("canvas");
    c.width = W;
    c.height = H;
    const x = c.getContext("2d");
    x.fillStyle = "#fff";
    x.fillRect(0, 0, W, H);
    cur.regions.forEach(finishAnim);
    x.imageSmoothingQuality = "high";
    if (cur.kind === "raster") {
      for (const c of [ui.fc, ui.cv, ui.lc]) x.drawImage(c, 0, 0, W, H);
    } else {
      await drawSvg(x, cur.fills, W, H);
      x.drawImage(ui.cv, 0, 0, W, H);
      await drawSvg(x, cur.lines, W, H);
    }
    const title = book.pages[cur.i].title || "";
    if (title) {
      x.font = '600 28px "Nunito", system-ui, sans-serif';
      x.textAlign = "center";
      const w = x.measureText(title).width + 40;
      x.fillStyle = "rgba(255,255,255,0.85)";
      x.beginPath();
      x.roundRect ? x.roundRect((W - w) / 2, H - 56, w, 42, 21) : x.rect((W - w) / 2, H - 56, w, 42);
      x.fill();
      x.fillStyle = "rgba(43,36,32,0.7)";
      x.fillText(title, W / 2, H - 26);
    }
    return c;
  }

  async function saveImage() {
    if (!cur) return;
    const title = book.pages[cur.i].title || "seite";
    const name = "malbuch-" + (title.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "") || "seite") + ".png";
    ui.save.disabled = true;
    try {
      const canvas = await renderExport();
      const blob = await new Promise((res) => canvas.toBlob(res, "image/png"));
      const file = new File([blob], name, { type: "image/png" });
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file], title });
      } else {
        const a = el("a");
        a.href = URL.createObjectURL(blob);
        a.download = name;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 4000);
        showToast("Bild gespeichert 💛");
      }
    } catch (e) {
      if (!e || e.name !== "AbortError") showToast("Das Bild konnte nicht gespeichert werden.");
    }
    ui.save.disabled = false;
  }

  // ---------- Oberfläche ----------
  function syncUi() {
    if (!cur) return;
    const n = book.pages.length;
    ui.count.textContent = `${cur.i + 1}/${n}`;
    ui.prev.disabled = cur.i === 0;
    ui.next.disabled = cur.i >= n - 1;
    ui.undo.disabled = !cur.undo.length;
    ui.redo.disabled = !cur.redo.length;
    for (const [t, b] of Object.entries(ui.tools)) b.setAttribute("aria-pressed", String(t === st.tool));
    ui.sizes.hidden = st.tool === "fill";
    ui.sizeBtns.forEach((b, i) => b.setAttribute("aria-pressed", String(i === st.size)));
    ui.toggle.hidden = st.tool !== "brush";
    ui.toggle.setAttribute("aria-checked", String(st.clip));
    ui.tip.hidden = st.tool === "brush";
    ui.tip.textContent = st.tool === "fill" ? "Fläche antippen" : "Antippen entfernt Farbe";
    ui.dot.style.background = st.color;
    ui.picker.value = st.color;
    ui.swatches.forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.c === st.color)));
  }

  function setTool(t) { st.tool = t; syncUi(); }
  function setColor(c) {
    st.color = c.toLowerCase();
    if (st.tool === "eraser") st.tool = "fill";
    syncUi();
  }
  function go(d) {
    if (!cur) return;
    const i = cur.i + d;
    if (i >= 0 && i < book.pages.length) loadPage(i);
  }

  function buildHeader() {
    const head = el("div", "mb-head");
    ui.prev = button("mb-btn mb-nav", "◀", "Vorherige Seite", () => go(-1));
    ui.next = button("mb-btn mb-nav", "▶", "Nächste Seite", () => go(1));
    ui.count = el("span", "mb-count");
    ui.title = el("div", "mb-title");
    ui.save = button("mb-btn mb-save", "💾", "Bild speichern", saveImage);
    ui.save.title = "Bild speichern";
    const close = button("mb-btn mb-close", "×", "Ausmalbuch schließen", () => dlg.close());
    head.append(ui.prev, ui.count, ui.next, ui.title, ui.save, close);
    return head;
  }

  function buildTools() {
    const row = el("div", "mb-row");
    ui.tools = {};
    for (const [t, icon, name] of [["fill", "🪣", "Füllen"], ["brush", "🖍️", "Pinsel"], ["eraser", "🧽", "Radierer"]]) {
      const b = button("mb-tool", "", name, () => setTool(t));
      b.append(el("span", "mb-tool-icon", icon), el("span", "mb-tool-name", name));
      ui.tools[t] = b;
      row.appendChild(b);
    }
    row.appendChild(el("span", "mb-spacer"));
    ui.undo = button("mb-btn", "↶", "Rückgängig", undo);
    ui.redo = button("mb-btn", "↷", "Wiederholen", redo);
    row.append(ui.undo, ui.redo);
    return row;
  }

  function buildOptions() {
    const row = el("div", "mb-row mb-options");
    ui.sizes = el("div", "mb-sizes");
    ui.sizeBtns = ["S", "M", "L"].map((label, i) => {
      const b = button("mb-size", "", "Größe " + label, () => { st.size = i; syncUi(); });
      const d = el("span", "mb-size-dot");
      d.style.width = d.style.height = 8 + i * 8 + "px";
      b.appendChild(d);
      ui.sizes.appendChild(b);
      return b;
    });
    ui.toggle = button("mb-toggle", "", "", () => { st.clip = !st.clip; syncUi(); });
    ui.toggle.setAttribute("role", "switch");
    ui.toggle.append(el("span", "mb-knob"), el("span", "mb-toggle-text", "In den Linien"));
    ui.tip = el("span", "mb-tip");
    const reset = button("mb-btn mb-reset", "↺", "Seite zurücksetzen", resetPage);
    reset.title = "Seite zurücksetzen";
    row.append(ui.sizes, ui.toggle, ui.tip, el("span", "mb-spacer"), reset);
    return row;
  }

  function buildPalette() {
    const wrap = el("div", "mb-palette");
    const cur_ = el("label", "mb-cur");
    ui.dot = el("span", "mb-cur-dot");
    ui.picker = el("input", "mb-picker");
    ui.picker.type = "color";
    ui.picker.setAttribute("aria-label", "Eigene Farbe");
    ui.picker.addEventListener("input", () => setColor(ui.picker.value));
    cur_.append(ui.picker, ui.dot, el("span", "mb-cur-tag", "eigene"));
    const scroller = el("div", "mb-swatches");
    ui.swatches = PALETTE.map(([c, name]) => {
      const b = button("mb-swatch", "", name, () => setColor(c));
      b.dataset.c = c;
      b.style.background = c;
      scroller.appendChild(b);
      return b;
    });
    wrap.append(cur_, scroller);
    return wrap;
  }

  function buildStage() {
    ui.stage = el("div", "mb-stage");
    ui.sheet = el("div", "mb-sheet");
    ui.cv = el("canvas", "mb-layer mb-paint");
    ui.sv = el("canvas", "mb-layer mb-strokes");
    ui.bk = el("canvas");
    ui.fc = el("canvas", "mb-layer mb-fillc");
    ui.lc = el("canvas", "mb-layer mb-linec");
    ui.loading = el("div", "mb-loading", "Einen Moment …");
    ui.loading.hidden = true;
    ui.cv.getContext("2d", { willReadFrequently: true });
    ui.bk.getContext("2d", { willReadFrequently: true });
    ui.toast = el("div", "mb-toast");
    ui.toast.setAttribute("role", "status");
    ui.hint = button("mb-hint", "Farbe wählen, Fläche antippen. Mit zwei Fingern zoomen.", "", () => hideHint());
    ui.stage.append(ui.sheet, ui.toast, ui.hint, ui.loading);
    const s = ui.stage;
    s.addEventListener("pointerdown", onDown);
    s.addEventListener("pointermove", onMove);
    s.addEventListener("pointerup", onUp);
    s.addEventListener("pointercancel", onUp);
    s.addEventListener("wheel", onWheel, { passive: false });
    s.addEventListener("contextmenu", (e) => e.preventDefault());
    new ResizeObserver(fit).observe(s);
    return s;
  }

  function build() {
    dlg = el("dialog", "coloring-dialog");
    dlg.setAttribute("aria-label", "Ausmalbuch");
    const panel = el("div", "mb-panel");
    panel.append(buildTools(), buildOptions(), buildPalette());
    dlg.append(buildHeader(), buildStage(), panel);
    document.body.appendChild(dlg);
    dlg.addEventListener("close", onClose);
    dlg.addEventListener("keydown", (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") { e.preventDefault(); e.shiftKey ? redo() : undo(); }
    });
    window.addEventListener("pagehide", flush);
    document.addEventListener("visibilitychange", () => { if (document.hidden) flush(); });
  }

  function onClose() {
    discardStroke();
    flush();
    pointers.clear();
    g = pinch = panId = lastTap = null;
    clearTimeout(toastTimer);
    ui.toast.classList.remove("show");
  }

  function start(b, key_) {
    if (!b || !Array.isArray(b.pages) || !b.pages.length) return;
    if (!dlg) build();
    book = b;
    storeKey = key_ || "malbuch";
    cur = null;
    if (!dlg.open) dlg.showModal();
    ui.hint.hidden = lsGet(storeKey + "-hint") === "1";
    if (!ui.hint.hidden) lsSet(storeKey + "-hint", "1");
    fit();
    loadPage(0);
  }

  window.Malbuch = { start };
})();
