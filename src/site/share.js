// Progressive enhancement only: the page reads fine without this file.
document.documentElement.classList.add("has-js");

document.addEventListener("click", async (e) => {
  const btn = e.target.closest("[data-copy],[data-share]");
  if (!btn) return;
  const text = btn.getAttribute("data-text") || "";
  const url = btn.getAttribute("data-url") || location.href;
  if (btn.hasAttribute("data-share") && navigator.share) {
    try { await navigator.share({ text, url }); } catch (_) {}
    return;
  }
  try {
    await navigator.clipboard.writeText(btn.hasAttribute("data-share") ? `${text} ${url}` : text);
    const old = btn.textContent;
    btn.textContent = btn.getAttribute("data-done") || "Copied";
    setTimeout(() => { btn.textContent = old; }, 1800);
  } catch (_) {
    window.prompt("Copy:", text);
  }
});

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => navigator.serviceWorker.register(document.documentElement.dataset.base + "sw.js"));
}
