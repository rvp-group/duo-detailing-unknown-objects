// The texts set to the page's width (justified): one that fits on one line is centred instead. Checked again as the
// window changes width.
(() => {
  const SELECTOR = ".tldr, .demo-intro, .results-intro, .ack > p";  // not the method's steps: those stay on the left
  function check(el) {
    el.classList.remove("one-line");
    const line = parseFloat(getComputedStyle(el).lineHeight) || 24;
    const range = document.createRange();  // the text's own box, without the element's padding
    range.selectNodeContents(el);
    el.classList.toggle("one-line", range.getBoundingClientRect().height < 1.5 * line);
  }
  const all = () => document.querySelectorAll(SELECTOR).forEach(check);
  const resized = new ResizeObserver(() => requestAnimationFrame(all));
  resized.observe(document.body);
  if (document.fonts) document.fonts.ready.then(all);
  all();
})();
