// The sections' list on the left: a line down the whole window, filling as the page is read, and on it each section's
// name. The names of the sections still ahead wait stacked at the line's bottom; as a section comes into the window its
// name leaves the stack and rides with the section's title, up to the stack of the ones read, at the line's top. The
// section being read is marked; a click scrolls to its section (for DUO, to the title's screen, where the opening ends).
(() => {
  const toc = document.querySelector(".toc");
  if (!toc) return;
  const items = [...toc.querySelectorAll("li")];
  const links = items.map((li) => li.querySelector("a"));
  const sections = links.map((a) => (a.hash === "#top" ? null : document.querySelector(a.hash)));
  const titles = sections.map((s) => (s ? s.querySelector("h2") || s : null));
  const fill = toc.querySelector(".toc-line span");
  const rem = () => parseFloat(getComputedStyle(document.documentElement).fontSize);

  function place() {
    const h = items[0].offsetHeight, n = items.length;
    const top = 3 * rem(), bottom = innerHeight - 3 * rem();
    toc.style.setProperty("--top", `${top}px`);
    toc.style.setProperty("--bottom", `${innerHeight - bottom}px`);
    let current = 0;
    items.forEach((li, i) => {
      const lo = top + i * h, hi = bottom - (n - i) * h;  // its place in the stack at the top, and at the bottom
      const at = titles[i] ? titles[i].getBoundingClientRect().top : lo;
      const y = Math.min(Math.max(at, lo), hi);
      li.style.transform = `translateY(${y}px)`;
      if (at <= Math.max(lo, innerHeight * 0.4)) current = i;
    });
    const end = document.documentElement.scrollHeight - innerHeight;
    if (scrollY >= end - 2) current = items.length - 1;  // the page's end: its last section, however short
    items.forEach((li, i) => {
      links[i].toggleAttribute("aria-current", i === current);
      li.classList.toggle("read", i <= current);
    });
    fill.style.height = `${(end > 0 ? Math.min(scrollY / end, 1) : 0) * 100}%`;
  }

  links.forEach((a, i) => a.addEventListener("click", (e) => {
    e.preventDefault();
    const s = sections[i];
    // DUO: the title's screen, where the opening ends (its span, hero.js), not the opening itself
    const opening = parseFloat(document.body.style.getPropertyValue("--span")) || 0;
    const y = s ? s.getBoundingClientRect().top + scrollY - parseFloat(getComputedStyle(s).scrollMarginTop || 0) : opening;
    scrollTo({ top: y, behavior: "smooth" });
    history.replaceState(null, "", a.hash === "#top" ? location.pathname : a.hash);
  }));

  let queued = false;
  const later = () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; place(); });
  };
  addEventListener("scroll", later, { passive: true });
  addEventListener("resize", later);
  addEventListener("load", later);
  place();
})();
