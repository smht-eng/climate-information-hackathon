// Public report upload. The PDF goes straight to Supabase Storage (pending/),
// then a "pending" library record is created. Nothing is public until an
// editor verifies it, and the file is scanned and cleaned before that.
(function () {
  var form = document.getElementById("upload-form");
  if (!form) return;
  form.hidden = false;
  var noJs = document.getElementById("upload-nojs");
  if (noJs) noJs.hidden = true;

  var URL_BASE = form.dataset.url.replace(/\/$/, "");
  var KEY = form.dataset.key;
  var MAX = Number(form.dataset.maxMb) * 1024 * 1024;
  var statusEl = document.getElementById("upload-status");
  var bar = document.getElementById("upload-progress");
  var button = form.querySelector("button[type=submit]");

  function say(my, en, isError) {
    statusEl.className = isError ? "status error" : "status";
    statusEl.innerHTML = "";
    var a = document.createElement("p"); a.lang = "my"; a.textContent = my;
    var b = document.createElement("p"); b.lang = "en"; b.textContent = en;
    statusEl.appendChild(a); statusEl.appendChild(b);
  }

  function uuid() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    var b = crypto.getRandomValues(new Uint8Array(16));
    b[6] = (b[6] & 15) | 64; b[8] = (b[8] & 63) | 128;
    var h = Array.prototype.map.call(b, function (x) { return (x + 256).toString(16).slice(1); }).join("");
    return h.slice(0, 8) + "-" + h.slice(8, 12) + "-" + h.slice(12, 16) + "-" + h.slice(16, 20) + "-" + h.slice(20);
  }

  function isPdf(file) {
    return file.slice(0, 5).arrayBuffer().then(function (buf) {
      return String.fromCharCode.apply(null, new Uint8Array(buf)) === "%PDF-";
    });
  }

  // XHR (not fetch) so people on slow links can see upload progress.
  function uploadFile(path, file) {
    return new Promise(function (resolve, reject) {
      var x = new XMLHttpRequest();
      x.open("POST", URL_BASE + "/storage/v1/object/uploads/" + path);
      x.setRequestHeader("apikey", KEY);
      x.setRequestHeader("Content-Type", "application/pdf");
      x.setRequestHeader("x-upsert", "false");
      x.upload.onprogress = function (e) { if (e.lengthComputable) { bar.hidden = false; bar.value = e.loaded / e.total; } };
      x.onload = function () { x.status < 300 ? resolve() : reject(new Error(x.status + " " + x.responseText)); };
      x.onerror = function () { reject(new Error("network")); };
      x.send(file);
    });
  }

  form.addEventListener("submit", function (e) {
    e.preventDefault();
    var f = form.elements;
    if (f.website.value) return say("ကျေးဇူးတင်ပါသည်။", "Thank you."); // honeypot: bots fill hidden fields
    var file = f.file.files[0];
    if (!file) return say("PDF ဖိုင် ရွေးပါ။", "Please choose a PDF file.", true);
    if (file.size > MAX) return say("ဖိုင် အရွယ်အစား ကြီးလွန်းပါသည်။", "The file is larger than " + form.dataset.maxMb + " MB.", true);

    button.disabled = true;
    isPdf(file).then(function (ok) {
      if (!ok) throw Object.assign(new Error("notpdf"), { user: true });
      var id = uuid();
      var path = "pending/" + id + ".pdf";
      say("တင်နေသည်… ချိတ်ဆက်မှု နှေးလျှင် အချိန်ကြာနိုင်ပါသည်။", "Uploading… this can take a while on a slow connection.");
      return uploadFile(path, file).then(function () {
        var row = {
          id: id,
          file_path: path,
          title: f.title.value.trim(),
          author_org: f.author_org.value.trim(),
          year: Number(f.year.value),
          language: f.language.value,
          description: f.description.value.trim(),
          source_url: f.source_url.value.trim() || null,
          topic: f.topic.value || null,
          region: f.region.value || null,
          uploader_contact: f.uploader_contact.value.trim() || null,
        };
        return fetch(URL_BASE + "/rest/v1/library_items", {
          method: "POST",
          headers: { apikey: KEY, "Content-Type": "application/json", Prefer: "return=minimal" },
          body: JSON.stringify(row),
        }).then(function (r) { if (!r.ok) return r.text().then(function (t) { throw new Error(r.status + " " + t); }); });
      });
    }).then(function () {
      form.reset(); bar.hidden = true;
      say("ကျေးဇူးတင်ပါသည်။ အယ်ဒီတာ စစ်ဆေးပြီးမှ စာကြည့်တိုက်တွင် ပြသပါမည်။",
          "Thank you. Your report will appear in the library after an editor checks it.");
    }).catch(function (err) {
      bar.hidden = true;
      if (err.user) return say("PDF ဖိုင်သာ လက်ခံပါသည်။", "Only PDF files are accepted.", true);
      if (/Too many uploads/.test(err.message)) return say("ယခု တင်သူ များနေပါသည်။ နောက်မှ ထပ်ကြိုးစားပါ။", "Too many uploads right now. Please try again later.", true);
      say("တင်၍ မရပါ။ နောက်မှ ထပ်ကြိုးစားပါ။", "Upload failed. Please try again later. (" + err.message.slice(0, 80) + ")", true);
    }).then(function () { button.disabled = false; });
  });
})();
