// The method overview, step by step: the figure whole first, then each step zoomed on its block (data-box: x, y, width,
// height in fractions of the figure, from its top left), the rest of the figure faded around it, and its explanation
// under the bar. The bar's steps go to a step, its arrows (and the keyboard's) one step on or back.
(() => {
  const root = document.querySelector(".walk");
  if (!root) return;
  const view = root.querySelector(".walk-view");
  const layer = root.querySelector(".walk-layer");
  const spot = root.querySelector(".walk-spot");
  const items = [...root.querySelectorAll(".walk-steps li")];
  const title = root.querySelector(".walk-text h3");
  const text = root.querySelector(".walk-text p");
  const prev = root.querySelector(".walk-prev");
  const next = root.querySelector(".walk-next");
  const boxes = items.map((li) => li.dataset.box.split(/\s+/).map(Number));
  const MARGIN = 0.06;  // around a step's block, of the view
  let k = 0;

  function frame() {
    const cw = view.clientWidth, ch = view.clientHeight;
    const img = layer.querySelector("img");
    // laid out at its full size and scaled down (not up), so the zoomed views stay sharp
    const iw = Number(img.getAttribute("width")), ih = Number(img.getAttribute("height"));
    const [x, y, w, h] = boxes[k];
    const whole = w >= 1 && h >= 1;
    // the box, in the layer's pixels; the scale that fits it in the view with a margin, never below the whole figure's
    const bx = x * iw, by = y * ih, bw = w * iw, bh = h * ih;
    const fit = Math.min(cw / iw, ch / ih);
    const s = whole ? fit : Math.max(fit, Math.min((cw * (1 - 2 * MARGIN)) / bw, (ch * (1 - 2 * MARGIN)) / bh));
    let tx = cw / 2 - s * (bx + bw / 2), ty = ch / 2 - s * (by + bh / 2);
    // no white beyond the figure's edges where it is larger than the view
    if (s * iw >= cw) tx = Math.min(0, Math.max(cw - s * iw, tx)); else tx = (cw - s * iw) / 2;
    if (s * ih >= ch) ty = Math.min(0, Math.max(ch - s * ih, ty)); else ty = (ch - s * ih) / 2;
    layer.style.width = `${iw}px`;
    layer.style.height = `${ih}px`;
    layer.style.transform = `translate(${tx}px, ${ty}px) scale(${s})`;
    spot.style.left = `${bx}px`;
    spot.style.top = `${by}px`;
    spot.style.width = `${bw}px`;
    spot.style.height = `${bh}px`;
    spot.classList.toggle("on", !whole);
    root.querySelector(".walk-whole").classList.toggle("off", !whole);  // the sharp whole figure, over the layer
    spot.style.setProperty("--s", s);
  }

  function go(to) {
    k = Math.min(Math.max(to, 0), items.length - 1);
    items.forEach((li, i) => {
      const b = li.querySelector("button");
      b.toggleAttribute("aria-current", i === k);
      li.classList.toggle("done", i < k);
    });
    root.style.setProperty("--progress", items.length > 1 ? k / (items.length - 1) : 0);
    prev.disabled = k === 0;
    next.disabled = k === items.length - 1;
    root.querySelector(".walk-text").classList.remove("in");
    void root.offsetWidth;  // restart the text's fade
    title.textContent = `${k + 1}. ${items[k].querySelector("em").textContent}`;
    text.innerHTML = items[k].querySelector("p").innerHTML;
    root.querySelector(".walk-text").classList.add("in");
    frame();
  }

  items.forEach((li, i) => li.querySelector("button").addEventListener("click", () => go(i)));
  prev.addEventListener("click", () => go(k - 1));
  next.addEventListener("click", () => go(k + 1));
  root.addEventListener("keydown", (e) => {
    if (e.key === "ArrowRight") go(k + 1);
    else if (e.key === "ArrowLeft") go(k - 1);
    else return;
    e.preventDefault();
  });
  addEventListener("resize", () => { layer.classList.add("still"); frame(); requestAnimationFrame(() => layer.classList.remove("still")); });
  const img = layer.querySelector("img");
  if (img.complete) go(0); else { go(0); img.addEventListener("load", frame, { once: true }); }
})();
