// DUO under the pointer: a hole around it shows what lies under the letters, their classes (style.css: the letters in
// class colours, masked to a disc). The hole opens as the pointer comes in, follows it softly, and closes slowly once
// it leaves; moved frame by frame (no CSS transition), so it keeps up with a fast pointer, from any side.
(() => {
  const mark = document.querySelector(".wordmark");
  if (!mark) return;
  const still = matchMedia("(prefers-reduced-motion: reduce)");
  const RADIUS = 0.42;  // the hole's, of the letters' height
  const now = { x: 0, y: 0, r: 0 }, to = { x: 0, y: 0, r: 0 };
  let running = false, follow = 0.35, open = 0.18;  // of the way left, each frame

  function step() {
    let moving = false;
    for (const [k, rate] of [["x", follow], ["y", follow], ["r", open]]) {
      const d = to[k] - now[k];
      now[k] = Math.abs(d) < 0.3 || still.matches ? to[k] : now[k] + d * rate;
      if (now[k] !== to[k]) moving = true;
    }
    mark.style.setProperty("--hx", `${now.x}px`);
    mark.style.setProperty("--hy", `${now.y}px`);
    mark.style.setProperty("--hr", `${now.r}px`);
    if (moving) requestAnimationFrame(step); else running = false;
  }
  const go = () => { if (!running) { running = true; requestAnimationFrame(step); } };
  function at(e) {
    const b = mark.getBoundingClientRect();
    to.x = e.clientX - b.left;
    to.y = e.clientY - b.top;
  }

  // at the opening, once: a hole sweeps across the letters on its own, to show there is something under them; the
  // pointer coming in takes over
  let shown = false, hovering = false;
  function sweep() {
    if (shown || hovering || still.matches || scrollY > 10) return;
    shown = true;
    const b = mark.getBoundingClientRect();
    const R = RADIUS * b.height, T = 1900, t0 = performance.now();
    const ease = (t) => t * t * (3 - 2 * t);
    function tick(t) {
      if (shown !== true) return;  // the pointer took over
      const u = Math.min((t - t0) / T, 1);
      to.x = now.x = -0.05 * b.width + ease(u) * 1.1 * b.width;
      to.y = now.y = 0.5 * b.height;
      to.r = R * Math.sin(Math.PI * Math.min(u * 1.15, 1));  // opens, crosses, closes
      go();
      if (u < 1) requestAnimationFrame(tick);
      else { to.r = 0; shown = "done"; }
    }
    requestAnimationFrame(tick);
  }
  setTimeout(sweep, 900);

  mark.addEventListener("pointerenter", (e) => {
    hovering = true;
    if (shown === true) shown = "done";  // stop the opening sweep where it is
    at(e);
    if (now.r < 1) { now.x = to.x; now.y = to.y; }  // a new hole: where the pointer is, growing from nothing
    to.r = RADIUS * mark.getBoundingClientRect().height;
    open = 0.18;
    go();
  });
  mark.addEventListener("pointermove", (e) => { at(e); go(); });
  mark.addEventListener("pointerleave", () => {  // closes slowly, the colours lingering
    hovering = false;
    to.r = 0;
    open = 0.045;
    go();
  });
})();
