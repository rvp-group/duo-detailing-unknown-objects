// The citation's copy button: the BibTeX to the clipboard, and "Copied" for a moment.
(() => {
  const button = document.querySelector(".bibtex .copy");
  if (!button) return;
  const label = button.querySelector("span");
  const text = button.parentElement.querySelector("code").textContent;
  let timer = 0;
  button.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(text);
      label.textContent = "Copied";
    } catch {
      const range = document.createRange();  // no clipboard (an insecure page): select it, for Ctrl+C
      range.selectNodeContents(button.parentElement.querySelector("code"));
      getSelection().removeAllRanges();
      getSelection().addRange(range);
      label.textContent = "Press Ctrl+C";
    }
    button.classList.add("done");
    clearTimeout(timer);
    timer = setTimeout(() => { label.textContent = "Copy"; button.classList.remove("done"); }, 1800);
  });
})();
