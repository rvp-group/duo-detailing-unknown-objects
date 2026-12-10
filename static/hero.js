// The opening's scroll (static/style.css reads what this sets on <body>):
//   --span: how much is scrolled for the opening (0.8 of the screen); the stage's place in the page is right under it,
//   --p: 0 to 1 over that span (eased): DUO, the TL;DR and the background video fade away, the supplementary video fades in,
//   --y: the stage's top on screen while the opening plays (the stage fixed, so nothing scrolls: only this moves it),
//   from the title in the middle of the screen (DUO above it, the TL;DR below) to the stage at the top, on a smooth
//   curve that starts at rest and ends at the page's own speed, so the stage goes on with the page without a jolt once
//   it is back in it (.settled),
//   --fit: the widest supplementary video with which the title and the video fit in one screen (and --scale, --shrink:
//   when none does, the video scaled down just enough),
//   --slot: the stage's height, kept in the page for it while it is fixed.
(() => {
  const body = document.body;
  const slot = document.querySelector(".stage-slot");
  const stage = slot.querySelector(".stage");
  const block = stage.querySelector(".title-block");
  const reveal = stage.querySelector(".reveal");
  const wordmark = block.querySelector(".wordmark");
  const tldr = block.querySelector(".tldr");
  const RAISE = 0.04;  // the title a little above the middle of the screen, of the screen's height
  // in rem (the rem follows the window, static/style.css)
  const TOP = 1.75;  // the stage's top at the end, from the top of the screen (the page's padding over --span)
  const BOTTOM = 1.5;  // and the room left under the video
  const WIDEST = 72;  // the video's width at most
  const NARROWEST = 35;  // below this the three do not share a screen; the page scrolls on to the rest
  let span = 1;
  let start = 0;  // the stage's top on screen at the opening
  let end = 0;  // and once scrolled by `span`: its place in the page, at the top of the screen

  const ease = (t) => t * t * (3 - 2 * t);

  function fit(vh) {
    // the widest video that fits under the title (the stage shortest, if none does)
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
    const room = vh - (TOP + BOTTOM) * rem;
    body.style.setProperty("--scale", "1");
    body.style.setProperty("--shrink", "0px");
    const tall = (w) => {
      body.style.setProperty("--fit", `${w}px`);
      return stage.offsetHeight;
    };
    const widest = Math.min(WIDEST * rem, stage.clientWidth);
    const narrowest = NARROWEST * rem;
    let best = widest;
    let shortest = tall(widest);
    for (let w = widest; w >= narrowest; w -= 0.5 * rem) {
      const h = tall(w);
      if (h <= room) { best = w; shortest = h; break; }
      if (h < shortest) { best = w; shortest = h; }
    }
    tall(best);
    if (shortest > room && widest > narrowest) {  // no width fits: the video scaled down
      const r = reveal.offsetHeight;
      const scale = Math.max(0.6, 1 - (shortest - room) / r);
      body.style.setProperty("--scale", scale.toFixed(4));
      body.style.setProperty("--shrink", `${(-(1 - scale) * r).toFixed(1)}px`);
    }
  }

  function measure() {
    const vh = window.innerHeight;
    span = Math.round(vh * 0.8);
    body.style.setProperty("--span", `${span}px`);
    fit(vh);
    body.style.setProperty("--slot", `${stage.offsetHeight}px`);
    end = slot.offsetTop - span;
    const above = wordmark.offsetHeight + parseFloat(getComputedStyle(wordmark).marginBottom);
    const below = tldr.offsetHeight + parseFloat(getComputedStyle(tldr).marginTop);
    const group = above + block.offsetHeight + below;
    start = Math.max(above + 16, (vh - group) / 2 - RAISE * vh + above);
  }

  function update() {
    const s = Math.max(window.scrollY, 0);
    const t = Math.min(s / span, 1);  // (the page is at least --span and a screen long: it gets to 1)
    body.style.setProperty("--p", ease(t).toFixed(4));
    body.classList.toggle("settled", s >= span);
    // Hermite from `start` (at rest) to `end`, leaving at the page's speed (-1 px per px scrolled; less if the way is
    // short, so the stage never goes down)
    const exit = -Math.min(span, 3 * Math.max(start - end, 0));
    const y = (2 * t ** 3 - 3 * t ** 2 + 1) * start + (3 * t ** 2 - 2 * t ** 3) * end + (t ** 3 - t ** 2) * exit;
    body.style.setProperty("--y", `${y.toFixed(2)}px`);
  }

  function refresh() { measure(); update(); }

  let queued = false;
  window.addEventListener("scroll", () => {
    if (!queued) {
      queued = true;
      requestAnimationFrame(() => { update(); queued = false; });
    }
  }, { passive: true });
  window.addEventListener("resize", refresh);
  document.fonts.ready.then(refresh);
  window.addEventListener("load", refresh);
  refresh();
})();
