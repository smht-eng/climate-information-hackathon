// Library search and filters. Without JavaScript the full list still shows.
(function () {
  var form = document.getElementById("lib-filter");
  var items = Array.prototype.slice.call(document.querySelectorAll(".lib-item"));
  var count = document.getElementById("lib-count");
  if (!form || !items.length) return;
  form.hidden = false;
  function apply() {
    var q = form.q.value.trim().toLowerCase();
    var f = { topic: form.topic.value, region: form.region.value, language: form.language.value, year: form.year.value };
    var shown = 0;
    items.forEach(function (el) {
      var ok = (!q || el.textContent.toLowerCase().indexOf(q) >= 0) &&
        (!f.topic || el.dataset.topic === f.topic) &&
        (!f.region || el.dataset.region === f.region) &&
        (!f.language || el.dataset.language === f.language) &&
        (!f.year || el.dataset.year === f.year);
      el.hidden = !ok;
      if (ok) shown++;
    });
    if (count) count.textContent = shown + " / " + items.length;
  }
  form.addEventListener("input", apply);
  form.addEventListener("submit", function (e) { e.preventDefault(); apply(); });
  apply();
})();
