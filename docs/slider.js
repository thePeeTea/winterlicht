// Foto-Slider: Fotos nebeneinander, wischen oder Pfeile tippen.
// Unter jedem Foto kann ein eigener Text stehen.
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

  function render(slider) {
    const slides = slider.slides;
    const wrap = el("section", "slider");
    const stage = el("div", "slider-stage");
    const track = el("div", "slider-track");
    stage.append(track);

    slides.forEach((slide, i) => {
      const item = el("figure", "slider-slide");
      const blur = el("div", "slider-blur");
      blur.style.backgroundImage = `url("${slide.image}")`;
      item.append(blur);
      const img = document.createElement("img");
      img.src = slide.image;
      img.alt = "";
      img.loading = i < 2 ? "eager" : "lazy";
      item.append(img);
      track.append(item);
    });

    const prev = el("button", "slider-arrow prev", "‹");
    const next = el("button", "slider-arrow next", "›");
    prev.type = next.type = "button";
    prev.setAttribute("aria-label", "Vorheriges Foto");
    next.setAttribute("aria-label", "Nächstes Foto");
    const counter = el("span", "slider-counter");
    if (slides.length > 1) stage.append(prev, next, counter);

    const dots = el("div", "slider-dots");
    const dotButtons = slides.map((_, i) => {
      const dot = el("button", "slider-dot");
      dot.type = "button";
      dot.setAttribute("aria-label", `Foto ${i + 1}`);
      dot.addEventListener("click", () => go(i));
      dots.append(dot);
      return dot;
    });
    // Alle Texte liegen übereinander, damit das Fenster beim Wischen nicht springt.
    const caption = el("div", "slider-caption");
    const captions = slides.map((slide) => {
      const box = el("div", "slider-text");
      box.append(...paragraphs(slide.caption));
      caption.append(box);
      return box;
    });
    caption.hidden = slides.every((slide) => !slide.caption);
    wrap.append(stage);
    if (slides.length > 1) wrap.append(dots);
    wrap.append(caption);

    let current = -1, target = 0;

    function go(i) {
      i = Math.max(0, Math.min(slides.length - 1, i));
      target = i;
      track.scrollTo({ left: i * track.clientWidth, behavior: "smooth" });
    }

    function show(i) {
      if (i === current) return;
      current = i;
      counter.textContent = `${i + 1} / ${slides.length}`;
      dotButtons.forEach((dot, j) => dot.classList.toggle("active", j === i));
      prev.disabled = i === 0;
      next.disabled = i === slides.length - 1;
      captions.forEach((box, j) => box.classList.toggle("active", j === i));
    }

    let ticking = false;
    track.addEventListener("scroll", () => {
      if (ticking) return;
      ticking = true;
      requestAnimationFrame(() => {
        ticking = false;
        const width = Math.max(1, track.clientWidth);
        const i = Math.round(track.scrollLeft / width);
        // Steht der Slider genau auf einem Foto, gilt das als neues Ziel (auch nach dem Wischen).
        if (Math.abs(track.scrollLeft - i * width) < 2) target = i;
        show(i);
      });
    });
    prev.addEventListener("click", () => go(target - 1));
    next.addEventListener("click", () => go(target + 1));

    show(0);
    return wrap;
  }

  window.Slider = { render };
})();
