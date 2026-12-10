// The Matterport3D houses: DUO against ActiveSGM, the five at once, one orbit per house and per mode
// (static/video/compare/{house}_{mode}.mp4, by compare.py on rvp-04), all of one length. A mode picked loads each
// house's clip in the video behind the one shown, at one time for all (the first house's), and each swaps once it is
// there, so the orbits go on together without a jump. They play while on screen; with reduced motion asked for, a
// click on one plays or pauses it.
(() => {
  const root = document.querySelector(".results");
  if (!root) return;
  const BASE = "static/video/compare/", V = "?v=2";
  const NAMES = { rgb: "RGB", semantics: "Semantics", depth: "Depth", normals: "Normals" };
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const modes = root.querySelector(".results-modes");
  let mode = modes.querySelector("[aria-pressed='true']").dataset.mode;
  let visible = false, started = false, ticket = 0;

  const tiles = [...root.querySelectorAll(".results-tile")].map((el) => {
    const [front, back] = el.querySelectorAll("video");
    return { el, scene: el.dataset.scene, front, back };
  });
  const src = (tile) => `${BASE}${tile.scene}_${mode}.mp4${V}`;
  const label = (tile) => `${tile.scene}, ${NAMES[mode]}: DUO on the left, ActiveSGM on the right`;
  const running = () => visible && !still;

  function show() {  // each house's clip in the mode: into its back video, at the shared time, then swapped in
    const t = ++ticket;
    const at = tiles[0].front.currentTime || 0;
    for (const tile of tiles) {
      const { back } = tile;
      const playing = !tile.front.paused;
      back.preload = "auto";
      back.src = src(tile);
      back.poster = mode === "rgb" ? `${BASE}${tile.scene}.jpg${V}` : "";
      back.addEventListener("loadedmetadata", () => {
        if (t !== ticket) return;
        back.currentTime = at % (back.duration || 1);
        back.addEventListener("seeked", () => {
          if (t !== ticket) return;
          const swap = () => {
            if (t !== ticket) return;
            back.removeAttribute("aria-hidden");
            back.setAttribute("aria-label", label(tile));
            tile.front.setAttribute("aria-hidden", "true");
            tile.front.removeAttribute("aria-label");
            tile.front.pause();
            [tile.front, tile.back] = [back, tile.front];
          };
          if (playing || running()) back.play().then(swap, swap);
          else swap();
        }, { once: true });
      }, { once: true });
    }
  }

  modes.addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b || b.dataset.mode === mode) return;
    mode = b.dataset.mode;
    for (const x of modes.querySelectorAll("button")) x.setAttribute("aria-pressed", String(x === b));
    show();
  });
  if (still) {
    for (const tile of tiles) {
      tile.el.addEventListener("click", () => (tile.front.paused ? tile.front.play() : tile.front.pause()));
    }
  }

  // the clips once the houses are near, all from the start together; playing only while on screen
  new IntersectionObserver((entries) => {
    visible = entries.some((x) => x.isIntersecting);
    if (visible && !started) {
      started = true;
      for (const tile of tiles) { tile.front.preload = "auto"; tile.front.src = src(tile); }
    }
    if (still) return;
    for (const tile of tiles) {
      if (visible) tile.front.play().catch(() => {});
      else tile.front.pause();
    }
  }, { rootMargin: "200px" }).observe(root.querySelector(".results-grid"));
})();
