// Rubbellos: Eine goldene Schicht liegt über dem Gutschein.
// Mit dem Finger (oder der Maus) freirubbeln, ab etwa 60 Prozent fällt der Rest weg,
// dann gibt es Konfetti. Einmal freigerubbelt bleibt es offen.
(function () {
  "use strict";

  const CONFETTI = ["#e8b04b", "#f6dc8c", "#c0352b", "#2c6a48", "#f6efe4", "#ff8fa3"];

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
  }

  function load(key) {
    try { return localStorage.getItem(key); } catch { return null; }
  }

  function save(key, value) {
    try { localStorage.setItem(key, value); } catch { /* privates Fenster */ }
  }

  function buzz(pattern) {
    try { if (navigator.vibrate) navigator.vibrate(pattern); } catch { /* egal */ }
  }

  function star(ctx, x, y, r) {
    ctx.beginPath();
    for (let i = 0; i < 8; i++) {
      const a = (i * Math.PI) / 4 - Math.PI / 2;
      const d = i % 2 ? r * 0.38 : r;
      ctx.lineTo(x + Math.cos(a) * d, y + Math.sin(a) * d);
    }
    ctx.closePath();
    ctx.fill();
  }

  function render(content, storeKey) {
    const wrap = el("section", "scratch");
    const card = el("div", "scratch-card");
    card.append(content);
    const hint = el("p", "scratch-hint", "Rubbel mit dem Finger über das Gold ✨");
    wrap.append(card, hint);

    if (load(storeKey) === "frei") {
      hint.hidden = true;
      return wrap;
    }

    const canvas = el("canvas", "scratch-layer");
    const shine = el("div", "scratch-shine");
    const fx = el("div", "scratch-fx");
    card.append(canvas, shine, fx);
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    let ready = false, done = false, last = null, strokes = 0, lastFlake = 0, cheered = false;

    function paint() {
      const w = card.clientWidth, h = card.clientHeight;
      if (!w || !h) return false;
      const ratio = window.devicePixelRatio || 1;
      canvas.width = Math.round(w * ratio);
      canvas.height = Math.round(h * ratio);
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);

      const gold = ctx.createLinearGradient(0, 0, w, h);
      gold.addColorStop(0, "#f7dc8e");
      gold.addColorStop(0.3, "#e2a93f");
      gold.addColorStop(0.5, "#fbe7a6");
      gold.addColorStop(0.7, "#d9992f");
      gold.addColorStop(1, "#b97b22");
      ctx.fillStyle = gold;
      ctx.fillRect(0, 0, w, h);

      // feine Riffelung wie bei echten Rubbellosen
      ctx.strokeStyle = "rgba(255, 255, 255, 0.08)";
      ctx.lineWidth = 1;
      for (let x = -h; x < w; x += 5) {
        ctx.beginPath();
        ctx.moveTo(x, h);
        ctx.lineTo(x + h, 0);
        ctx.stroke();
      }

      // Glitzerpunkte, immer gleich verteilt
      let seed = 7;
      const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
      for (let i = 0; i < (w * h) / 180; i++) {
        ctx.fillStyle = rand() > 0.45 ? "rgba(255,255,255,0.55)" : "rgba(130,80,15,0.25)";
        ctx.beginPath();
        ctx.arc(rand() * w, rand() * h, rand() * 1.5 + 0.4, 0, Math.PI * 2);
        ctx.fill();
      }

      // gestrichelter Innenrahmen
      ctx.strokeStyle = "rgba(110, 65, 10, 0.45)";
      ctx.lineWidth = 2;
      ctx.setLineDash([7, 6]);
      ctx.beginPath();
      ctx.roundRect(9, 9, w - 18, h - 18, 9);
      ctx.stroke();
      ctx.setLineDash([]);

      // Sternchen in den Ecken
      ctx.fillStyle = "rgba(255, 250, 225, 0.9)";
      star(ctx, 30, 30, 9);
      star(ctx, w - 30, h - 30, 9);
      star(ctx, w - 34, 28, 5);
      star(ctx, 34, h - 28, 5);

      // Beschriftung mit leichter Prägung
      const big = Math.min(30, w / 10);
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.font = `700 ${big}px Fraunces, Georgia, serif`;
      ctx.fillStyle = "rgba(255, 245, 210, 0.7)";
      ctx.fillText("Rubbellos", w / 2, h / 2 - 13);
      ctx.fillStyle = "rgba(95, 55, 8, 0.9)";
      ctx.fillText("Rubbellos", w / 2 - 1, h / 2 - 14);
      ctx.font = `800 ${Math.min(13, w / 26)}px Nunito, system-ui, sans-serif`;
      ctx.letterSpacing = "3px";
      ctx.fillStyle = "rgba(95, 55, 8, 0.75)";
      ctx.fillText("HIER RUBBELN", w / 2, h / 2 + 20);
      ctx.letterSpacing = "0px";

      ctx.globalCompositeOperation = "destination-out";
      ready = true;
      return true;
    }

    // Erst zeichnen, wenn das Fenster offen ist, die Karte eine Größe hat
    // und die Schriften geladen sind.
    const observer = new ResizeObserver(() => {
      if (ready || !card.clientWidth) return;
      const fonts = document.fonts ? document.fonts.ready : Promise.resolve();
      fonts.then(() => { if (!ready && paint()) observer.disconnect(); });
    });
    observer.observe(card);

    function point(e) {
      const box = canvas.getBoundingClientRect();
      return { x: e.clientX - box.left, y: e.clientY - box.top };
    }

    // kleine Goldflocken, die beim Rubbeln abfallen
    function flakes(p) {
      const now = performance.now();
      if (now - lastFlake < 35) return;
      lastFlake = now;
      for (let i = 0; i < 3; i++) {
        const f = el("span", "scratch-flake");
        const size = 3 + Math.random() * 5;
        f.style.width = f.style.height = `${size}px`;
        f.style.left = `${p.x}px`;
        f.style.top = `${p.y}px`;
        fx.append(f);
        const dx = (Math.random() - 0.5) * 70, dy = 40 + Math.random() * 70;
        f.animate([
          { transform: "translate(-50%, -50%) rotate(0deg)", opacity: 1 },
          { transform: `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px)) rotate(${Math.random() * 360}deg)`, opacity: 0 },
        ], { duration: 600 + Math.random() * 400, easing: "cubic-bezier(.3,.1,.6,1)" }).onfinish = () => f.remove();
      }
    }

    function scratch(from, to) {
      ctx.strokeStyle = "#000";
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.lineWidth = Math.max(34, card.clientWidth / 9);
      ctx.beginPath();
      ctx.moveTo(from.x, from.y);
      ctx.lineTo(to.x, to.y);
      ctx.stroke();
      flakes(to);
      if (++strokes % 8 === 0) check();
    }

    // Anteil der freigerubbelten Fläche grob schätzen (jedes 16. Pixel).
    function check() {
      const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      let clear = 0, total = 0;
      for (let i = 3; i < data.length; i += 64) {
        total++;
        if (data[i] < 40) clear++;
      }
      const share = clear / total;
      if (share > 0.6) reveal();
      else if (share > 0.3 && !cheered) {
        cheered = true;
        hint.textContent = "Weiter so, gleich hast du's! 👀";
      }
    }

    function confetti() {
      const w = card.clientWidth, h = card.clientHeight;
      for (let i = 0; i < 120; i++) {
        const c = el("span", "scratch-confetti");
        c.style.background = CONFETTI[i % CONFETTI.length];
        c.style.left = `${w / 2}px`;
        c.style.top = `${h / 2}px`;
        if (i % 3 === 0) c.style.borderRadius = "50%";
        fx.append(c);
        const angle = Math.random() * Math.PI * 2;
        const dist = 90 + Math.random() * Math.max(w, h) * 0.7;
        const dx = Math.cos(angle) * dist, dy = Math.sin(angle) * dist * 0.75;
        c.animate([
          { transform: "translate(-50%, -50%) rotate(0deg) scale(0.4)", opacity: 1 },
          { transform: `translate(calc(-50% + ${dx * 0.8}px), calc(-50% + ${dy * 0.8}px)) rotate(${Math.random() * 540}deg) scale(1)`, opacity: 1, offset: 0.55 },
          { transform: `translate(calc(-50% + ${dx}px), calc(-50% + ${dy + 120}px)) rotate(${Math.random() * 900}deg) scale(0.9)`, opacity: 0 },
        ], { duration: 1300 + Math.random() * 700, easing: "cubic-bezier(.15,.7,.4,1)" }).onfinish = () => c.remove();
      }
    }

    function reveal() {
      if (done) return;
      done = true;
      save(storeKey, "frei");
      canvas.classList.add("gone");
      shine.remove();
      card.classList.add("won");
      hint.textContent = "Freigerubbelt! 🎉";
      buzz([25, 40, 60]);
      confetti();
      setTimeout(() => canvas.remove(), 700);
    }

    canvas.addEventListener("pointerdown", (e) => {
      if (!ready || done) return;
      canvas.setPointerCapture(e.pointerId);
      shine.classList.add("off");
      buzz(10);
      last = point(e);
      scratch(last, { x: last.x + 0.1, y: last.y });
    });
    canvas.addEventListener("pointermove", (e) => {
      if (!last || done) return;
      const p = point(e);
      scratch(last, p);
      last = p;
    });
    for (const type of ["pointerup", "pointercancel"]) {
      canvas.addEventListener(type, () => {
        if (last && !done) check();
        last = null;
      });
    }

    return wrap;
  }

  window.Scratch = { render };
})();
