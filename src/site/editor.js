// Editor tools: sign in (Supabase Auth), edit bulletins, moderate the library,
// read the edit log. Talks to Supabase's REST API directly (no SDK download).
// What an editor may do is enforced by row-level security in the database,
// not by this script.
(function () {
  var root = document.getElementById("ed");
  var URL_BASE = root.dataset.url.replace(/\/$/, "");
  var KEY = root.dataset.key;
  var LIMITS = { short: Number(root.dataset.shortMax), long: Number(root.dataset.longMax) };
  var session = JSON.parse(sessionStorage.getItem("ft-session") || "null");
  var editorName = "";
  var $ = function (id) { return document.getElementById(id); };

  // ---- helpers -------------------------------------------------------------
  function el(tag, attrs, children) {
    var e = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) {
      if (k === "text") e.textContent = attrs[k];
      else if (k.slice(0, 2) === "on") e.addEventListener(k.slice(2), attrs[k]);
      else e.setAttribute(k, attrs[k]);
    });
    (children || []).forEach(function (c) { if (c) e.appendChild(typeof c === "string" ? document.createTextNode(c) : c); });
    return e;
  }
  function msg(node, text, isError) { node.className = isError ? "status error" : "status"; node.textContent = text; }
  var seg = window.Intl && Intl.Segmenter ? new Intl.Segmenter("my", { granularity: "grapheme" }) : null;
  function glen(s) { if (!seg) return s.length; var n = 0; for (var _ of seg.segment(s)) n++; return n; }

  function auth(path, body) {
    return fetch(URL_BASE + "/auth/v1/" + path, {
      method: "POST", headers: { apikey: KEY, "Content-Type": "application/json" }, body: JSON.stringify(body),
    }).then(function (r) { return r.json().then(function (j) { if (!r.ok) throw new Error(j.error_description || j.msg || r.status); return j; }); });
  }
  function saveSession(j) {
    session = { access_token: j.access_token, refresh_token: j.refresh_token, expires_at: Date.now() + j.expires_in * 1000 - 60000, user: j.user };
    sessionStorage.setItem("ft-session", JSON.stringify(session));
  }
  function fresh() {
    if (session && Date.now() < session.expires_at) return Promise.resolve();
    return auth("token?grant_type=refresh_token", { refresh_token: session.refresh_token }).then(saveSession);
  }
  function api(path, opts) {
    opts = opts || {};
    return fresh().then(function () {
      var h = { apikey: KEY, Authorization: "Bearer " + session.access_token };
      Object.keys(opts.headers || {}).forEach(function (k) { h[k] = opts.headers[k]; });
      return fetch(URL_BASE + path, { method: opts.method || "GET", headers: h, body: opts.body });
    }).then(function (r) {
      if (!r.ok) return r.text().then(function (t) { throw new Error(r.status + " " + t.slice(0, 200)); });
      return r.status === 204 ? null : r.text().then(function (t) { return t ? JSON.parse(t) : null; });
    });
  }
  var json = function (o) { return { "Content-Type": "application/json", Prefer: o || "return=minimal" }; };

  // ---- sign in -------------------------------------------------------------
  function showLogin() { $("login").hidden = false; $("app").hidden = true; }
  $("login").addEventListener("submit", function (e) {
    e.preventDefault();
    var f = e.target.elements;
    msg($("login-status"), "Signing in…");
    auth("token?grant_type=password", { email: f.email.value, password: f.password.value })
      .then(saveSession).then(start)
      .catch(function (err) { msg($("login-status"), "Sign-in failed: " + err.message, true); });
  });
  $("logout").addEventListener("click", function () {
    sessionStorage.removeItem("ft-session"); session = null; location.reload();
  });

  function start() {
    api("/rest/v1/editors?select=name&user_id=eq." + session.user.id).then(function (rows) {
      if (!rows.length) { msg($("login-status"), "This account is not an editor. Ask an admin to add you.", true); showLogin(); return; }
      editorName = rows[0].name;
      $("who").textContent = editorName;
      $("login").hidden = true; $("app").hidden = false;
      loadDates();
    }).catch(function (err) { msg($("login-status"), err.message, true); showLogin(); });
  }

  // ---- tabs ----------------------------------------------------------------
  document.querySelectorAll("[data-tab]").forEach(function (b) {
    b.addEventListener("click", function () {
      document.querySelectorAll("[data-tab]").forEach(function (x) { x.className = x === b ? "primary" : ""; });
      ["bulletins", "library", "log"].forEach(function (t) { $("tab-" + t).hidden = t !== b.dataset.tab; });
      if (b.dataset.tab === "library") loadLibrary();
      if (b.dataset.tab === "log") loadLog();
    });
  });

  // ---- bulletins -------------------------------------------------------------
  var FIELDS = ["my_short", "my_long", "en_short", "en_long"];
  function updateCounts() {
    FIELDS.forEach(function (id) {
      var max = /short/.test(id) ? LIMITS.short : LIMITS.long;
      var n = glen($(id).value);
      var c = document.querySelector('[data-for="' + id + '"]');
      c.textContent = n + " / " + max;
      c.className = n > max ? "count over" : "count";
    });
  }
  FIELDS.forEach(function (id) { $(id).addEventListener("input", updateCounts); });

  function loadDates() {
    Promise.all([
      fetch("../bulletin/index.json").then(function (r) { return r.ok ? r.json() : []; }),
      api("/rest/v1/bulletin_overrides?select=bulletin_date,status&order=bulletin_date.desc&limit=60"),
    ]).then(function (res) {
      var dates = res[0].slice();
      res[1].forEach(function (o) { if (dates.indexOf(o.bulletin_date) < 0) dates.push(o.bulletin_date); });
      dates.sort().reverse();
      var sel = $("b-date"); sel.innerHTML = "";
      dates.forEach(function (d) { sel.appendChild(el("option", { value: d, text: d })); });
      if (dates.length) loadBulletin(dates[0]);
    });
  }
  $("b-date").addEventListener("change", function (e) { loadBulletin(e.target.value); });

  function loadBulletin(date) {
    $("b-form").hidden = true; msg($("b-status-msg"), "");
    Promise.all([
      fetch("../bulletin/" + date + ".json").then(function (r) { return r.ok ? r.json() : null; }),
      api("/rest/v1/bulletin_overrides?bulletin_date=eq." + date),
    ]).then(function (res) {
      var pub = res[0], o = res[1][0];
      var text = (o && o.text) || (pub && pub.text);
      if (!text) { msg($("b-status-msg"), "No text found for this date.", true); return; }
      $("my_short").value = text.my.short; $("my_long").value = text.my.long;
      $("en_short").value = text.en.short; $("en_long").value = text.en.long;
      $("b-status").value = (o && o.status) || "published";
      $("b-regen").checked = false; $("b-audio").value = "";
      $("b-meta").textContent = o ? "Last edited by " + (o.editor_name || "an editor") + " at " + new Date(o.updated_at).toLocaleString() : "Automatic text, not edited yet.";
      $("b-form").hidden = false;
      updateCounts();
    }).catch(function (err) { msg($("b-status-msg"), err.message, true); });
  }

  $("b-save").addEventListener("click", function () {
    var date = $("b-date").value;
    var over = FIELDS.filter(function (id) { return glen($(id).value) > (/short/.test(id) ? LIMITS.short : LIMITS.long); });
    if (over.length) return msg($("b-status-msg"), "Too long: " + over.join(", "), true);
    var file = $("b-audio").files[0];
    var row = {
      bulletin_date: date,
      text: { my: { short: $("my_short").value.trim(), long: $("my_long").value.trim() }, en: { short: $("en_short").value.trim(), long: $("en_long").value.trim() } },
      status: $("b-status").value,
      regenerate_audio: $("b-regen").checked,
      edited_by: session.user.id,
      editor_name: editorName,
      updated_at: new Date().toISOString(),
    };
    msg($("b-status-msg"), "Saving…");
    var upload = Promise.resolve();
    if (file) {
      if (file.size > 10 * 1048576) return msg($("b-status-msg"), "MP3 is larger than 10 MB.", true);
      row.recorded_audio_path = date + ".mp3";
      row.regenerate_audio = false;
      upload = api("/storage/v1/object/recordings/" + date + ".mp3", { method: "POST", body: file, headers: { "Content-Type": "audio/mpeg", "x-upsert": "true" } });
    }
    upload.then(function () {
      return api("/rest/v1/bulletin_overrides", { method: "POST", body: JSON.stringify(row), headers: json("resolution=merge-duplicates,return=minimal") });
    }).then(function () { msg($("b-status-msg"), "Saved. The public site updates within about 15 minutes."); loadBulletin(date); })
      .catch(function (err) { msg($("b-status-msg"), "Save failed: " + err.message, true); });
  });

  // ---- library ---------------------------------------------------------------
  var FIELDS_LIB = ["title", "author_org", "year", "language", "topic", "region", "description", "source_url"];
  function libCard(item, editable) {
    var inputs = {};
    var rows = FIELDS_LIB.map(function (f) {
      var input = f === "description" ? el("textarea", { rows: "3" }) : el("input", {});
      input.value = item[f] == null ? "" : item[f];
      input.disabled = !editable;
      inputs[f] = input;
      return el("label", {}, [f.replace("_", " "), input]);
    });
    var status = el("div", { class: "status" });
    var scan = item.scan_status === "clean" ? "Scan passed, file details removed." : item.scan_status ? "Scan: " + item.scan_status : "Waiting for malware scan (runs every 15 minutes).";
    var actions = [];
    if (item.scan_status === "clean") {
      actions.push(el("button", { type: "button", text: "Open PDF", onclick: function () {
        api("/storage/v1/object/sign/uploads/" + item.file_path, { method: "POST", body: JSON.stringify({ expiresIn: 600 }), headers: json() })
          .then(function (j) { window.open(URL_BASE + "/storage/v1" + j.signedURL, "_blank", "noopener"); })
          .catch(function (err) { msg(status, err.message, true); });
      } }));
    }
    function patch(extra, done) {
      var body = {};
      FIELDS_LIB.forEach(function (f) { var v = inputs[f].value.trim(); body[f] = v === "" ? null : f === "year" ? Number(v) : v; });
      Object.keys(extra).forEach(function (k) { body[k] = extra[k]; });
      api("/rest/v1/library_items?id=eq." + item.id, { method: "PATCH", body: JSON.stringify(body), headers: json() })
        .then(function () { msg(status, done); setTimeout(loadLibrary, 800); })
        .catch(function (err) { msg(status, err.message, true); });
    }
    if (editable) {
      actions.push(el("button", { type: "button", text: "Save details", onclick: function () { patch({}, "Saved."); } }));
      if (item.scan_status === "clean") {
        actions.push(el("button", { type: "button", class: "primary", text: "Verify and publish", onclick: function () {
          patch({ status: "verified", reject_reason: null, reviewed_by: session.user.id, reviewed_at: new Date().toISOString() }, "Verified. It appears in the public library within about 15 minutes.");
        } }));
      }
      actions.push(el("button", { type: "button", text: "Reject", onclick: function () {
        var reason = prompt("Reason for rejecting (kept in the edit log):");
        if (!reason) return;
        patch({ status: "rejected", reject_reason: reason, reviewed_by: session.user.id, reviewed_at: new Date().toISOString() }, "Rejected.");
      } }));
    }
    var meta = "Submitted " + new Date(item.created_at).toLocaleString() + (item.uploader_contact ? " · contact: " + item.uploader_contact : "") +
      (item.status !== "pending" ? " · " + item.status + (item.reject_reason ? ": " + item.reject_reason : "") : "");
    return el("div", { class: "card upload" }, [el("p", { class: "meta", text: meta }), el("p", { class: "meta", text: scan })].concat(rows).concat([el("div", { class: "share" }, actions), status]));
  }
  function loadLibrary() {
    var q = $("lib-queue"), d = $("lib-done");
    q.textContent = "Loading…"; d.textContent = "";
    api("/rest/v1/library_items?select=*&order=created_at.desc&limit=100").then(function (rows) {
      q.textContent = ""; d.textContent = "";
      var pending = rows.filter(function (r) { return r.status === "pending"; });
      if (!pending.length) q.appendChild(el("p", { class: "meta", text: "Nothing waiting." }));
      pending.forEach(function (r) { q.appendChild(libCard(r, true)); });
      rows.filter(function (r) { return r.status !== "pending"; }).slice(0, 20).forEach(function (r) { d.appendChild(libCard(r, true)); });
    }).catch(function (err) { q.textContent = err.message; });
  }

  // ---- edit log --------------------------------------------------------------
  function loadLog() {
    var body = $("log-rows"); body.textContent = "";
    api("/rest/v1/edit_log?select=*&order=at.desc&limit=200").then(function (rows) {
      rows.forEach(function (r) {
        var changes = r.changes ? Object.keys(r.changes).filter(function (k) { return k !== "text" || r.action !== "submitted"; }).join(", ") : "";
        body.appendChild(el("tr", {}, [
          el("td", { text: new Date(r.at).toLocaleString() }),
          el("td", { text: r.editor_name || (r.action === "submitted" ? "public upload" : "system") }),
          el("td", { text: r.action + " " + r.table_name.replace("_", " ") + " " + r.record_id.slice(0, 10) }),
          el("td", { text: changes }),
        ]));
      });
    }).catch(function (err) { body.appendChild(el("tr", {}, [el("td", { text: err.message })])); });
  }

  if (session) start(); else showLogin();
})();
