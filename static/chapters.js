// The supplementary video's chapters: a bar of one segment per chapter (as long as the chapter), filling as the video
// plays, under the video; each chapter's name under its segment. A click on the bar goes to that point, a click on a
// name to its chapter's start; the chapter playing is marked in both.
(() => {
  const root = document.querySelector(".chapters");
  if (!root) return;
  const video = root.closest("section").querySelector("video");
  const track = root.querySelector(".chapter-track");
  const buttons = [...root.querySelectorAll(".chapter-list button")];
  const starts = buttons.map((b) => Number(b.dataset.t));
  const names = buttons.map((b) => b.lastChild.textContent.trim());
  const mmss = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, "0")}`;
  let segments = [], fills = [], current = -1;

  function build() {
    const end = video.duration;
    track.replaceChildren();
    segments = starts.map((t, k) => {
      const seg = document.createElement("div");
      seg.className = "chapter-seg";
      seg.style.flexGrow = String((k + 1 < starts.length ? starts[k + 1] : end) - t);
      const fill = document.createElement("span");
      seg.append(fill);
      const tip = document.createElement("span");
      tip.className = "chapter-tip";
      tip.textContent = `${mmss(t)} · ${names[k]}`;
      seg.append(tip);
      seg.addEventListener("click", (e) => {
        const box = seg.getBoundingClientRect();
        const to = k + 1 < starts.length ? starts[k + 1] : end;
        seek(t + ((e.clientX - box.left) / box.width) * (to - t));
      });
      track.append(seg);
      buttons[k].parentElement.style.flexGrow = seg.style.flexGrow;  // the name under its segment
      return seg;
    });
    fills = segments.map((s) => s.firstChild);
    update();
  }

  function seek(t) {
    video.currentTime = Math.min(Math.max(t, 0), video.duration - 0.05);
    if (video.paused) video.play().catch(() => {});
  }

  function update() {
    const t = video.currentTime, end = video.duration;
    let k = starts.length - 1;
    while (k > 0 && t < starts[k]) k--;
    fills.forEach((fill, i) => {
      const to = i + 1 < starts.length ? starts[i + 1] : end;
      fill.style.width = `${Math.min(Math.max((t - starts[i]) / (to - starts[i]), 0), 1) * 100}%`;
    });
    if (k !== current) {
      current = k;
      buttons.forEach((b, i) => b.toggleAttribute("aria-current", i === k));
      segments.forEach((s, i) => s.classList.toggle("now", i === k));
    }
  }

  buttons.forEach((b, k) => b.addEventListener("click", () => seek(starts[k] + 0.01)));
  video.addEventListener("timeupdate", update);
  const tick = () => { update(); if (!video.paused) requestAnimationFrame(tick); };  // smooth while it plays
  video.addEventListener("play", () => requestAnimationFrame(tick));
  video.addEventListener("seeked", update);
  if (video.readyState >= 1) build();
  else video.addEventListener("loadedmetadata", build, { once: true });
})();
