const YEAR = 2026;
// Durcheinander wie bei einem echten Adventskalender.
const ORDER = [7, 15, 2, 21, 11, 4, 18, 9, 23, 1, 13, 6, 20, 16, 3, 10, 24, 8, 14, 19, 5, 12, 22, 17];
const DAY = 86400000;
// Unterschiedlich große Türchen; 24 ist das große in der Mitte.
const WIDE = [3, 6, 8, 11, 12, 15, 17, 19, 22];
const RIBBON = [1, 5, 9, 14, 20, 24];

const $ = (s) => document.querySelector(s);

const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch {} },
};

let meta;
let key;

const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

async function deriveKey(password) {
  const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", salt: unb64(meta.salt), iterations: meta.iter, hash: "SHA-256" },
    base, { name: "AES-GCM", length: 256 }, false, ["decrypt"]);
}

async function decrypt(box, k = key) {
  const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(box.iv) }, k, unb64(box.ct));
  return new TextDecoder().decode(plain);
}

async function tryPassword(password) {
  try {
    const k = await deriveKey(password);
    if (await decrypt(meta.check, k) !== "emma") return false;
    key = k;
    return true;
  } catch {
    return false;
  }
}

// Zum Testen auf dem eigenen Rechner: http://localhost:8000/?heute=2026-12-05
function today() {
  const local = ["localhost", "127.0.0.1"].includes(location.hostname);
  const override = local && new URLSearchParams(location.search).get("heute");
  const d = override ? new Date(override + "T12:00") : new Date();
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

const doorDate = (n) => new Date(YEAR, 11, n);
const daysUntil = (n) => Math.round((doorDate(n) - today()) / DAY);

function openedDoors() {
  try { return new Set(JSON.parse(store.get("kalender-offen") || "[]")); } catch { return new Set(); }
}

function markOpened(n) {
  const opened = openedDoors();
  opened.add(n);
  store.set("kalender-offen", JSON.stringify([...opened]));
}

let toastTimer;
function toast(text) {
  const el = $("#toast");
  el.textContent = text;
  el.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("show"), 2600);
}

function showCountdown() {
  const left = daysUntil(24);
  const el = $("#countdown");
  if (left > 1) el.textContent = `Noch ${left} Tage bis Heiligabend`;
  else if (left === 1) el.textContent = "Morgen ist Heiligabend!";
  else if (left === 0) el.textContent = "Frohe Weihnachten! 🎄";
  else el.textContent = "";
}

function renderGrid() {
  const grid = $("#grid");
  const opened = openedDoors();
  grid.replaceChildren(...ORDER.map((n) => {
    const door = document.createElement("button");
    door.type = "button";
    door.className = "door";
    door.dataset.n = n;
    door.setAttribute("aria-label", `Türchen ${n}`);
    const left = daysUntil(n);
    if (left > 0) door.classList.add("locked");
    else if (opened.has(n)) door.classList.add("opened");
    else door.classList.add("ready");
    if (left === 0) door.classList.add("today");
    door.classList.add(`p${n % 6}`);
    if (n === 24) door.classList.add("big");
    else if (WIDE.includes(n)) door.classList.add("wide");
    if (RIBBON.includes(n)) door.classList.add("ribbon");
    door.innerHTML = `<span class="leaf"><span class="tag">${n}</span></span>`;
    door.addEventListener("click", () => openDoor(n, door));
    return door;
  }));
  grid.hidden = false;
}

async function openDoor(n, door) {
  const left = daysUntil(n);
  if (left > 0) {
    door.classList.remove("shake");
    void door.offsetWidth;
    door.classList.add("shake");
    toast(left === 1 ? "Noch einmal schlafen ✨" : `Noch ${left} Tage Geduld ✨`);
    return;
  }

  door.classList.add("opening");
  let day;
  try {
    const res = await fetch(`data/${String(n).padStart(2, "0")}.json`, { cache: "no-cache" });
    if (!res.ok) throw new Error("fehlt");
    day = JSON.parse(await decrypt(await res.json()));
  } catch {
    door.classList.remove("opening");
    toast("Dieses Türchen wird noch gefüllt 🎁");
    return;
  }

  markOpened(n);
  setTimeout(() => {
    door.classList.remove("opening", "ready");
    door.classList.add("opened");
    showDay(n, day);
  }, 450);
}

function showDay(n, day) {
  $("#door-date").textContent = `${n}. Dezember`;
  const body = $("#door-body");
  body.replaceChildren();

  for (const src of day.images || []) {
    const img = document.createElement("img");
    img.src = src;
    img.alt = "";
    body.append(img);
  }
  if (day.title) body.append(el("h2", "", day.title));
  body.append(...paragraphs(day.text));
  if (day.slider) body.append(window.Slider.render(day.slider));
  for (const src of day.audio || []) {
    const audio = document.createElement("audio");
    audio.controls = true;
    audio.src = src;
    body.append(audio);
  }
  if (day.coupon) body.append(renderCoupon(day.coupon, n));
  if (day.scratch) body.append(window.Scratch.render(renderCoupon(day.scratch, n), `scratch-${n}`));
  if (day.quiz) body.append(renderQuiz(day.quiz));
  if (day.game) body.append(renderGame(day.game));
  if (day.coloring) body.append(renderColoring(day.coloring, day.title, n));
  if (day.puzzle) body.append(window.Puzzle.render(day.puzzle, `puzzle-${n}`));
  if (day.memory) body.append(window.Memory.render(day.memory, `memory-${n}`));
  if (day.wordsearch) body.append(window.WordSearch.render(day.wordsearch, `wortsuche-${n}`));

  const dialog = $("#door-dialog");
  dialog.showModal();
  dialog.scrollTop = 0;
}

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
      p.append(...linkify(line));
    });
    return p;
  });
}

// Macht https-Links im Text anklickbar (z. B. ein Song auf Spotify).
function linkify(line) {
  return line.split(/(https:\/\/\S+)/).filter(Boolean).map((part) => {
    if (!part.startsWith("https://")) return part;
    const a = el("a", "", "Hier anhören ▶");
    a.href = part;
    a.target = "_blank";
    a.rel = "noopener";
    return a;
  });
}

function renderCoupon(coupon, n) {
  const ticket = el("div", "ticket");
  const main = el("div", "ticket-main");
  main.append(el("p", "ticket-label", "Gutschein"), el("h3", "", coupon.title), ...paragraphs(coupon.text));
  if (coupon.valid) main.append(el("p", "ticket-valid", `Gültig bis ${coupon.valid}`));
  const stub = el("div", "ticket-stub");
  stub.append(el("span", "", "Nr."), el("strong", "", String(n)));
  ticket.append(main, stub);
  return ticket;
}

function renderQuiz(quiz) {
  const wrap = el("div", "quiz");
  if (quiz.title) wrap.append(el("h2", "", quiz.title));
  wrap.append(...paragraphs(quiz.intro));
  const box = el("div", "quiz-box");
  wrap.append(box);
  const total = quiz.questions.length;
  let i = 0;
  let score = 0;

  function question() {
    const q = quiz.questions[i];
    const list = el("div", "quiz-answers");
    box.replaceChildren(el("p", "quiz-progress", `Frage ${i + 1} von ${total}`), el("h3", "", q.q), list);
    q.answers.forEach((text, idx) => {
      const button = el("button", "quiz-answer", text);
      button.type = "button";
      button.addEventListener("click", () => answer(idx, list, q));
      list.append(button);
    });
  }

  function answer(idx, list, q) {
    [...list.children].forEach((button, j) => {
      button.disabled = true;
      if (j === q.correct) button.classList.add("right");
      else if (j === idx) button.classList.add("wrong");
    });
    const right = idx === q.correct;
    if (right) score++;
    box.append(el("p", "quiz-feedback", right ? "Richtig! 🎉" : "Knapp daneben 🙈"));
    if (q.note) box.append(el("p", "quiz-note", q.note));
    const next = el("button", "quiz-next", i + 1 < total ? "Weiter" : "Zum Ergebnis");
    next.type = "button";
    next.addEventListener("click", () => {
      i++;
      if (i < total) question();
      else result();
      box.scrollIntoView({ behavior: "smooth", block: "nearest" });
    });
    box.append(next);
    next.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }

  function result() {
    let verdict = "Hmm … da müssen wir wohl noch mehr Zeit zusammen verbringen 😏";
    if (score === total) verdict = "Perfekt! Niemand kennt uns so gut wie du 💛";
    else if (score >= total / 2) verdict = "Sehr gut! Fast alles gewusst 😊";
    const again = el("button", "quiz-next secondary", "Nochmal spielen");
    again.type = "button";
    again.addEventListener("click", () => { i = 0; score = 0; question(); });
    box.replaceChildren(
      el("p", "quiz-progress", "Ergebnis"),
      el("p", "quiz-score", `${score} von ${total}`),
      el("p", "quiz-verdict", verdict),
      ...paragraphs(quiz.outro),
      again,
    );
  }

  question();
  return wrap;
}

function renderGame(game) {
  const wrap = el("div", "game-start");
  if (game.title) wrap.append(el("h2", "", game.title));
  wrap.append(...paragraphs(game.intro));
  const button = el("button", "quiz-next", "Spiel starten 🎮");
  button.type = "button";
  button.addEventListener("click", () => window.Labyrinth.start(game));
  wrap.append(button);
  return wrap;
}

function renderColoring(coloring, title, n) {
  const button = el("button", "quiz-next", "Malbuch öffnen 🎨");
  button.type = "button";
  button.addEventListener("click", () => window.Malbuch.start({ title, pages: coloring.pages }, `malbuch-${n}`));
  return button;
}

function setupDialog() {
  const dialog = $("#door-dialog");
  dialog.querySelector(".close").addEventListener("click", () => dialog.close());
  dialog.addEventListener("click", (e) => { if (e.target === dialog) dialog.close(); });
  dialog.addEventListener("close", () => dialog.querySelectorAll("audio").forEach((a) => a.pause()));
}

function showLogin() {
  const form = $("#login");
  form.hidden = false;
  $("#password").focus();
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const password = $("#password").value;
    const button = form.querySelector("button");
    button.disabled = true;
    const ok = await tryPassword(password);
    button.disabled = false;
    if (!ok) {
      $("#login-error").hidden = false;
      return;
    }
    store.set("kalender-pw", password);
    form.hidden = true;
    renderGrid();
  });
}

function snow() {
  const canvas = $("#snow");
  const ctx = canvas.getContext("2d");
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  let flakes = [];
  function resize() {
    canvas.width = innerWidth * devicePixelRatio;
    canvas.height = innerHeight * devicePixelRatio;
    const count = Math.min(90, Math.round(innerWidth / 8));
    flakes = Array.from({ length: count }, () => ({
      x: Math.random() * canvas.width,
      y: Math.random() * canvas.height,
      r: (Math.random() * 1.8 + 0.6) * devicePixelRatio,
      v: (Math.random() * 0.5 + 0.3) * devicePixelRatio,
      d: Math.random() * Math.PI * 2,
    }));
  }
  function frame() {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = "rgba(255, 255, 255, 0.75)";
    for (const f of flakes) {
      f.y += f.v;
      f.d += 0.01;
      f.x += Math.sin(f.d) * 0.3 * devicePixelRatio;
      if (f.y > canvas.height) { f.y = -f.r; f.x = Math.random() * canvas.width; }
      ctx.beginPath();
      ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
      ctx.fill();
    }
    requestAnimationFrame(frame);
  }
  addEventListener("resize", resize);
  resize();
  frame();
}

async function main() {
  snow();
  showCountdown();
  setupDialog();
  try {
    const res = await fetch("data/meta.json", { cache: "no-cache" });
    if (!res.ok) throw new Error();
    meta = await res.json();
  } catch {
    const msg = $("#message");
    msg.textContent = "Der Kalender wird gerade noch vorbereitet …";
    msg.hidden = false;
    return;
  }
  const saved = store.get("kalender-pw");
  if (saved && await tryPassword(saved)) renderGrid();
  else showLogin();
}

main();
