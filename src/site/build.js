// Static site generator. Reads bulletins/*.json and writes dist/.
// Pages work without JavaScript; share.js only adds copy / share buttons.

import { mkdirSync, readdirSync, readFileSync, writeFileSync, copyFileSync, existsSync, rmSync } from "node:fs";
import path from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";
import { loadConfig, rootPath, readJsonIfExists } from "../lib/config.js";
import { LABELS } from "../writer/phrases.js";

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const paras = (text) => esc(text).split(/\n+/).map((p) => `<p>${p}</p>`).join("");

export function loadBulletins(dir = rootPath("bulletins")) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f))
    .map((f) => JSON.parse(readFileSync(path.join(dir, f), "utf8")))
    .filter((b) => b.status === "published")
    .sort((a, b) => b.date.localeCompare(a.date));
}

function layout({ project, title, base, body, lang = "my" }) {
  return `<!doctype html>
<html lang="${lang}" data-base="${base}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(project.tagline_en)}">
<link rel="stylesheet" href="${base}style.css">
<link rel="manifest" href="${base}manifest.webmanifest">
<link rel="alternate" type="application/rss+xml" title="${esc(project.name)}" href="${base}feed.xml">
<meta name="theme-color" content="#b4532a">
</head>
<body>
<a class="skip" href="#main">Skip to content</a>
<header>
<a class="brand" href="${base}">${esc(project.name)}</a>
<p class="tag"><span lang="my">${esc(project.tagline_my)}</span><br><span lang="en">${esc(project.tagline_en)}</span></p>
<nav>
<a href="${base}">ယနေ့ / Today</a>
<a href="${base}archive.html">မှတ်တမ်း / Archive</a>
<a href="${base}library.html">စာကြည့်တိုက် / Library</a>
<a href="${base}upload.html">တင်ရန် / Upload</a>
<a href="${base}about.html">အကြောင်း / About &amp; sources</a>
</nav>
</header>
<main id="main">
${body}
</main>
<footer>
<p lang="en">${esc(project.name)} is an independent community project. It is not a government or official agency. Data: Open-Meteo, Copernicus (CAMS, GloFAS), ECMWF, NOAA, USGS, GDACS, Thai Meteorological Department. See <a href="${base}about.html">About &amp; sources</a> for licences.</p>
</footer>
<script src="${base}share.js" defer></script>
</body>
</html>
`;
}

function shareBlock(b, project, lang, url) {
  const text = b.text[lang].short;
  const t = encodeURIComponent(text);
  const u = encodeURIComponent(url);
  const L = lang === "my"
    ? { copy: "စာတို ကူးယူရန်", done: "ကူးယူပြီး", share: "မျှဝေရန်" }
    : { copy: "Copy short text", done: "Copied", share: "Share" };
  return `<div class="share">
<button class="js-only primary" data-share data-text="${esc(text)}" data-url="${esc(url)}">${L.share}</button>
<button class="js-only" data-copy data-text="${esc(text)}" data-done="${L.done}">${L.copy}</button>
<a href="https://www.facebook.com/sharer/sharer.php?u=${u}" rel="noopener">Facebook</a>
<a href="https://t.me/share/url?url=${u}&amp;text=${t}" rel="noopener">Telegram</a>
<a href="viber://forward?text=${t}%20${u}">Viber</a>
<a href="https://wa.me/?text=${t}%20${u}" rel="noopener">WhatsApp</a>
</div>`;
}

const STATUS_EN = { much_lower: "much lower than usual", lower: "lower than usual", normal: "normal", higher: "higher than usual", much_higher: "much higher than usual" };

function mekongCard(b) {
  const m = b.facts.mekong ?? [];
  if (!m.length) return "";
  const rows = m.map((r) => `<tr><td>${esc(r.location.name_en)}<br><span lang="my">${esc(r.location.name_my)}</span></td><td>${esc(r.values.discharge_m3s)} m³/s</td><td>${esc(r.values.normal_m3s)} m³/s</td><td>${esc(r.values.percent_of_normal)}% · ${esc(STATUS_EN[r.status])}</td><td>${esc(r.trend)}</td></tr>`).join("");
  return `<h2><span lang="my">မဲခေါင်မြစ်</span> · <span lang="en">Mekong</span></h2>
<div class="card"><table><thead><tr><th>Point</th><th>Flow today</th><th>Normal this month</th><th>Compared with normal</th><th>Next 7 days</th></tr></thead><tbody>${rows}</tbody></table>
<p class="meta" lang="en">GloFAS river model. It does not know about dam releases upstream in China, which can change levels quickly. "Normal" is the median daily flow for this month since 1984.</p></div>`;
}

function regionalTable(b) {
  const rs = b.facts.regional ?? [];
  if (!rs.length) return "";
  const rows = rs.map((h) => {
    const where = h.location ? `${esc(h.location.name_en)}, ${esc(h.location.country_en)}<br><span class="meta">next to ${esc(h.location.next_to)}</span>` : esc(h.values?.country ?? "");
    const v = Object.entries(h.values ?? {}).filter(([k, x]) => x != null && typeof x !== "object" && !/_my$|country/.test(k)).map(([k, x]) => `${esc(k.replace(/_/g, " "))}: ${esc(x)}`).join("<br>");
    const link = h.link ? ` <a href="${esc(h.link)}" rel="noopener">details</a>` : "";
    return `<tr><td>${esc(LABELS[h.level]?.en ?? h.level)}${link}<br><span lang="my">${esc(LABELS[h.level]?.my ?? "")}</span></td><td>${where}</td><td>${esc(h.day ?? "")}</td><td>${v}</td></tr>`;
  }).join("");
  return `<h2><span lang="my">အနီးနားဒေသ</span> · <span lang="en">Nearby: storms and severe weather</span></h2>
<div class="card"><table><thead><tr><th>What</th><th>Where</th><th>Day</th><th>Values</th></tr></thead><tbody>${rows}</tbody></table>
<p class="meta" lang="en">Cyclones in the Bay of Bengal, Andaman Sea and South China Sea, and severe weather just across the border. These are not forecasts for Myanmar towns.</p></div>`;
}

function hazardTable(b) {
  const hs = b.facts.hazards;
  if (!hs.length) return "";
  const rows = hs.map((h) => {
    const v = Object.entries(h.values).filter(([, x]) => x != null && typeof x !== "object").map(([k, x]) => `${esc(k.replace(/_/g, " "))}: ${esc(x)}`).join("<br>");
    return `<tr><td>${esc(LABELS[h.level]?.en ?? h.level)}<br><span lang="my">${esc(LABELS[h.level]?.my ?? "")}</span></td><td>${esc(h.location?.name_en ?? "")}${h.location ? `<br><span lang="my">${esc(h.location.name_my)}</span>` : ""}</td><td>${esc(h.day)}</td><td>${v}</td><td class="conf-${h.confidence}">${esc(h.confidence)}</td></tr>`;
  }).join("");
  return `<h2>Details / အသေးစိတ်</h2>
<div class="card"><table><thead><tr><th>Hazard</th><th>Place</th><th>Day</th><th>Values</th><th>Confidence</th></tr></thead><tbody>${rows}</tbody></table>
<p class="meta">Confidence is <b>high</b> when two independent models (or a model and an observation) agree, and <b>medium</b> ("possible") when only one does.</p></div>`;
}

function sourcesBlock(b) {
  const ok = b.sources.map((s) => `<li><a href="${esc(s.url)}" rel="noopener">${esc(s.source_name)}</a> — ${esc(s.dataset)}<br><span class="ts">Data: ${esc(s.data_valid_time)} · fetched ${esc(s.fetched_at)}</span></li>`).join("");
  const bad = b.sources_unavailable.map((s) => `<li class="unavailable">${esc(s.source_name)}: unavailable today, not used / ယနေ့ မရရှိပါ</li>`).join("");
  return `<h2>Sources / ရင်းမြစ်များ</h2><ul class="sources">${ok}${bad}</ul>`;
}

// The long text often opens with the short text; don't show it twice.
const longWithoutShort = (long, short) => (long.startsWith(short) ? long.slice(short.length).trim() : long);

export function bulletinBody(b, project, base) {
  const url = `${project.site_url}/bulletin/${b.date}.html`;
  const edited = b.edited_by_human ? ` <span class="badge edited" lang="en">Edited by a human</span>` : ` <span class="badge" lang="en">Automatic</span>`;
  const audio = b.audio?.status === "ok"
    ? `<audio controls preload="none" src="${base}${esc(b.audio.path)}"></audio><p><a href="${base}${esc(b.audio.path)}" download>MP3 ဒေါင်းလုဒ် / Download MP3</a></p>`
    : `<p class="meta">Audio is not available for this bulletin. / ဤသတင်းလွှာအတွက် အသံဖိုင် မရှိပါ။</p>`;
  return `<h1><span lang="my">ရာသီဥတု သတင်းလွှာ</span> · <span lang="en">Bulletin</span> ${esc(b.date)}</h1>
<p class="meta">07:00 MMT${edited}</p>

<section lang="my" class="card">
<p class="short">${esc(b.text.my.short)}</p>
${audio}
<div class="long">${paras(longWithoutShort(b.text.my.long, b.text.my.short))}</div>
${shareBlock(b, project, "my", url)}
<p class="disclaimer">${esc(b.disclaimer.my)}</p>
</section>

<section lang="en" class="card">
<p class="short">${esc(b.text.en.short)}</p>
<div class="long">${paras(longWithoutShort(b.text.en.long, b.text.en.short))}</div>
${shareBlock(b, project, "en", url)}
<p class="disclaimer">${esc(b.disclaimer.en)}</p>
</section>

<p class="meta"><a href="${base}bulletin/${b.date}.txt">Plain text</a> · <a href="${base}bulletin/${b.date}.json">JSON</a></p>
${hazardTable(b)}
${mekongCard(b)}
${regionalTable(b)}
${sourcesBlock(b)}`;
}

export function plainText(b, project) {
  const src = b.sources.map((s) => `- ${s.source_name}: ${s.dataset} (${s.data_valid_time}) ${s.url}`).join("\n");
  const bad = b.sources_unavailable.length ? `\nUnavailable today: ${b.sources_unavailable.map((s) => s.source_name).join(", ")}\n` : "";
  return `${project.name} — ${b.date}

[မြန်မာ]
${b.text.my.short}

${b.text.my.long}

${b.disclaimer.my}

[English]
${b.text.en.short}

${b.text.en.long}

${b.disclaimer.en}

Sources:
${src}
${bad}`;
}

function publicJson(b) {
  // Everything except raw facts internals that are not useful to re-publishers.
  const { facts, ...rest } = b;
  return { ...rest, hazards: facts.hazards, overview: facts.overview, mekong: facts.mekong ?? [], regional: facts.regional ?? [] };
}

function rss(bulletins, project) {
  const items = bulletins.slice(0, 30).map((b) => `<item>
<title>${esc(`${project.name} ${b.date}`)}</title>
<link>${esc(`${project.site_url}/bulletin/${b.date}.html`)}</link>
<guid isPermaLink="true">${esc(`${project.site_url}/bulletin/${b.date}.html`)}</guid>
<pubDate>${new Date(`${b.date}T00:30:00Z`).toUTCString()}</pubDate>
<description>${esc(`${b.text.my.short}\n\n${b.text.en.short}`)}</description>
</item>`).join("\n");
  return `<?xml version="1.0" encoding="utf-8"?>
<rss version="2.0"><channel>
<title>${esc(project.name)}</title>
<link>${esc(project.site_url)}/</link>
<description>${esc(project.tagline_en)}</description>
<language>my</language>
${items}
</channel></rss>
`;
}

function aboutBody(project, config) {
  const towns = config.locations.towns.map((t) => `${esc(t.name_en)} (<span lang="my">${esc(t.name_my)}</span>)`).join(", ");
  const rivers = config.locations.rivers.map((r) => esc(r.name_en)).join(", ");
  const th = config.thresholds;
  return `<h1 lang="en">About &amp; sources</h1>
<div lang="en">
<p>${esc(project.name)} publishes a short daily climate and disaster bulletin for northern and eastern Myanmar at 07:00 Myanmar Time, in Burmese and English, with every source listed underneath so anyone can check it. It is an independent community project, not a government or official agency.</p>

<h2>What it covers</h2>
<p>Every day: heat, rain, damaging wind and river floods, and the state of the Mekong along Myanmar's border. Only when they cross a threshold: smoke and haze, and earthquakes. Landslide risk, fire hotspots and observed rainfall will be added when those data sources are connected.</p>
<p>Towns: ${towns}.</p>
<p>River points: ${rivers}.</p>
<p><b>Nearby:</b> tropical cyclones in the Bay of Bengal, Andaman Sea and South China Sea (from GDACS), major disasters in neighbouring countries, Thai Meteorological Department warnings for the border, and forecasts of very heavy rain, extreme heat or damaging wind just across the border in ${config.locations.neighbours?.map((n) => `${esc(n.name_en)} (${esc(n.country_en)})`).join(", ") ?? ""}. These are shown separately and are never presented as forecasts for Myanmar towns.</p>

<h2>How warnings are decided</h2>
<ul>
<li>Heat caution: feels-like maximum ≥ ${th.heat.caution_apparent_max_c}°C. Heat danger: ≥ ${th.heat.danger_apparent_max_c}°C. Heat wave: maximum temperature at least ${th.heat.heatwave_min_max_c}°C and above the local 1991–2020 90th percentile for ${th.heat.heatwave_consecutive_days}+ days in a row.</li>
<li>Heavy rain: ≥ ${th.rain.heavy_mm} mm in a day. Very heavy rain: ≥ ${th.rain.very_heavy_mm} mm.</li>
<li>River floods: forecast river flow above the point's ${th.flood.watch_percentile}th (watch), ${th.flood.warning_percentile}th (warning) or ${th.flood.severe_percentile}th (severe) percentile of daily flow since 1984.</li>
<li>Unhealthy air: daily mean PM2.5 ≥ ${th.smoke.unhealthy_pm25} µg/m³; very unhealthy ≥ ${th.smoke.very_unhealthy_pm25} µg/m³.</li>
<li>Earthquakes: magnitude ≥ ${th.earthquake.min_magnitude} in the region in the last 24 hours, or ≥ ${th.earthquake.near_town_min_magnitude} within ${th.earthquake.near_town_km} km of a listed town.</li>
<li>Confidence: <b>high</b> when two independent weather models agree (ECMWF and NOAA GFS), or when a model is backed by a cross-check; <b>medium</b> ("possible") when only one does.</li>
</ul>

<h2>Limits</h2>
<p>River flood forecasts come from GloFAS, a global model with ~5 km cells built for larger rivers. It can miss flash floods in small mountain streams, so watch heavy-rain warnings in hilly areas. On the Mekong it does not know about dam releases upstream in China, which can raise or drop the river quickly; check the Mekong River Commission for observed water levels. Air quality comes from a ~45 km global model. Forecasts can be wrong: always check local conditions and listen to trusted local leaders.</p>
<p>The bulletin text is written automatically from the data. If an AI writer is used, it only receives the day's facts and every number it writes is checked against those facts. A badge shows when a person has reviewed or edited a bulletin.</p>

<h2>Data sources and licences</h2>
<ul class="sources">
<li><a href="https://open-meteo.com/">Open-Meteo</a> weather forecast (ECMWF IFS and NOAA GFS models), historical weather (ERA5 / ERA5-Land, Copernicus Climate Change Service) and flood API. Data licensed under <a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a>.</li>
<li>River discharge: GloFAS v4, <a href="https://emergency.copernicus.eu/">Copernicus Emergency Management Service</a>, via Open-Meteo.</li>
<li>Air quality: Copernicus Atmosphere Monitoring Service (CAMS) via Open-Meteo. Contains modified Copernicus Atmosphere Monitoring Service information.</li>
<li>Earthquakes: <a href="https://earthquake.usgs.gov/">USGS Earthquake Hazards Program</a> (public domain).</li>
<li>Disaster events: <a href="https://www.gdacs.org/">GDACS</a>, Global Disaster Alert and Coordination System (UN, European Commission JRC).</li>
<li>Thai border cross-check: <a href="https://data.tmd.go.th/">Thai Meteorological Department open data</a>. Used only to check our forecasts near the border, never as a forecast for Myanmar towns.</li>
</ul>

<h2>Learn more</h2>
<ul>
<li><a href="https://sites.research.google/floods/">Google Flood Hub</a> (river flood map)</li>
<li><a href="https://monitoring.mrcmekong.org/">Mekong River Commission near real-time monitoring</a> (observed Mekong water levels)</li>
<li><a href="https://landslides.nasa.gov/viewer">NASA Landslide Viewer</a></li>
<li><a href="https://firms.modaps.eosdis.nasa.gov/map/">NASA FIRMS fire map</a></li>
<li><a href="https://servir.adpc.net/">ADPC / SERVIR Southeast Asia</a></li>
</ul>

<h2>Re-publish</h2>
<p>Newsrooms and groups may re-publish the bulletin. Machine-readable versions: <a href="bulletin/latest.txt">latest.txt</a>, <a href="bulletin/latest.json">latest.json</a>, <a href="feed.xml">RSS</a>. Please keep the sources and the disclaimer.</p>

<h2>Privacy</h2>
<p>This site does not use cookies or tracking analytics and does not collect personal data from readers.</p>
</div>`;
}

const options = (list, label) => `<option value="">${esc(label)}</option>` + list.map((x) => `<option value="${esc(x)}">${esc(x)}</option>`).join("");
const langOptions = (langs, label) => `<option value="">${esc(label)}</option>` + Object.entries(langs).map(([k, v]) => `<option value="${esc(k)}">${esc(v)}</option>`).join("");
const fmtMb = (bytes) => (bytes ? `${(bytes / 1048576).toFixed(1)} MB` : "");

export function libraryBody(project, items) {
  const lib = project.library;
  const pdfUrl = (p) => `${project.supabase.url}/storage/v1/object/public/${p}`;
  const years = [...new Set(items.map((i) => i.year))].sort((a, b) => b - a);
  const list = items.map((i) => `<li class="card lib-item" data-topic="${esc(i.topic ?? "")}" data-region="${esc(i.region ?? "")}" data-language="${esc(i.language)}" data-year="${esc(i.year)}">
<p class="short">${esc(i.title)}</p>
<p class="meta">${esc(i.author_org)} · ${esc(i.year)} · ${esc(lib.languages[i.language] ?? i.language)}${i.topic ? ` · ${esc(i.topic)}` : ""}${i.region ? ` · ${esc(i.region)}` : ""}</p>
<p>${esc(i.description)}</p>
<p><a href="${esc(pdfUrl(i.published_path))}" rel="noopener">PDF ${esc(fmtMb(i.file_size))}</a>${i.source_url ? ` · <a href="${esc(i.source_url)}" rel="noopener">Original source / မူရင်း</a>` : ""} · <span class="badge edited">Verified by an editor / အယ်ဒီတာ စစ်ဆေးပြီး</span></p>
</li>`).join("");
  return `<h1><span lang="my">သုတေသန စာကြည့်တိုက်</span> · <span lang="en">Research library</span></h1>
<p class="meta"><span lang="my">မြန်မာနိုင်ငံ ရာသီဥတုနှင့် သဘာဝပတ်ဝန်းကျင်ဆိုင်ရာ သုတေသနနှင့် အစီရင်ခံစာများ။ အယ်ဒီတာ စစ်ဆေးပြီးသည်များသာ ပြသပါသည်။</span><br><span lang="en">Research and reports on climate and environment in Myanmar. Only items checked by an editor are shown.</span> <a href="upload.html">Upload a report / အစီရင်ခံစာ တင်ရန်</a></p>
<form id="lib-filter" class="card filters" hidden>
<input name="q" type="search" placeholder="ရှာရန် / Search" aria-label="Search">
<select name="topic" aria-label="Topic">${options(lib.topics, "Topic / ခေါင်းစဉ်")}</select>
<select name="region" aria-label="Region">${options(lib.regions, "Region / ဒေသ")}</select>
<select name="language" aria-label="Language">${langOptions(lib.languages, "Language / ဘာသာ")}</select>
<select name="year" aria-label="Year">${options(years.map(String), "Year / ခုနှစ်")}</select>
<span id="lib-count" class="meta"></span>
</form>
${items.length ? `<ul class="lib-list">${list}</ul>` : `<div class="card"><p lang="my">စစ်ဆေးပြီး အစီရင်ခံစာ မရှိသေးပါ။</p><p lang="en">No verified reports yet.</p></div>`}`;
}

export function editorPage(project) {
  return `<!doctype html>
<html lang="en" data-base="../">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>Editor — ${esc(project.name)}</title>
<link rel="stylesheet" href="../style.css">
</head>
<body>
<header><a class="brand" href="../">${esc(project.name)}</a> <span class="badge">Editors</span></header>
<main id="ed" data-url="${esc(project.supabase.url)}" data-key="${esc(project.supabase.publishable_key)}" data-short-max="${esc(project.writer.short_max)}" data-long-max="${esc(project.writer.long_max)}">
<noscript><p class="card">The editor needs JavaScript.</p></noscript>

<form id="login" class="card upload" hidden>
<h1>Editor sign-in</h1>
<label>Email<input name="email" type="email" required autocomplete="username"></label>
<label>Password<input name="password" type="password" required autocomplete="current-password"></label>
<button class="primary" type="submit">Sign in</button>
<div class="status" id="login-status" role="status"></div>
</form>

<div id="app" hidden>
<nav class="tabs"><button data-tab="bulletins" class="primary">Bulletins</button><button data-tab="library">Library queue</button><button data-tab="log">Edit log</button><span class="meta" id="who"></span><button id="logout">Sign out</button></nav>

<section id="tab-bulletins">
<div class="card upload">
<label>Bulletin date<select id="b-date"></select></label>
<div id="b-form" hidden>
<p class="meta" id="b-meta"></p>
<label>Burmese short <span class="count" data-for="my_short"></span><textarea id="my_short" lang="my" rows="3"></textarea></label>
<label>Burmese long <span class="count" data-for="my_long"></span><textarea id="my_long" lang="my" rows="9"></textarea></label>
<label>English short <span class="count" data-for="en_short"></span><textarea id="en_short" rows="3"></textarea></label>
<label>English long <span class="count" data-for="en_long"></span><textarea id="en_long" rows="9"></textarea></label>
<label>Status<select id="b-status"><option value="published">Published</option><option value="held">Held (hide from the site)</option></select></label>
<label class="inline"><input type="checkbox" id="b-regen"> Re-generate the Burmese audio from the edited text</label>
<label>Or upload a recorded voice (MP3, max 10 MB)<input type="file" id="b-audio" accept="audio/mpeg,.mp3"></label>
<button class="primary" id="b-save" type="button">Save</button>
<p class="meta">Saved changes appear on the public site within about 15 minutes.</p>
<div class="status" id="b-status-msg" role="status"></div>
</div>
</div>
</section>

<section id="tab-library" hidden>
<p class="meta">Pending uploads. A file can be opened only after the malware scan has passed and hidden file details were removed.</p>
<div id="lib-queue"></div>
<h2>Recently reviewed</h2>
<div id="lib-done"></div>
</section>

<section id="tab-log" hidden>
<div class="card"><table><thead><tr><th>When</th><th>Who</th><th>What</th><th>Changes</th></tr></thead><tbody id="log-rows"></tbody></table></div>
</section>
</div>
</main>
<script src="../editor.js" defer></script>
</body>
</html>
`;
}

export function uploadBody(project) {
  const lib = project.library;
  const year = new Date().getUTCFullYear();
  return `<h1><span lang="my">အစီရင်ခံစာ တင်ရန်</span> · <span lang="en">Upload a report</span></h1>
<div class="card">
<p lang="my">မြန်မာနိုင်ငံ ရာသီဥတုနှင့် သဘာဝပတ်ဝန်းကျင်ဆိုင်ရာ PDF သုတေသနနှင့် အစီရင်ခံစာများ (${esc(lib.max_mb)} MB အထိ) မျှဝေပါ။ ဖိုင်ကို ဗိုင်းရပ်စ် စစ်ဆေးပြီး၊ ဖိုင်အတွင်း ကိုယ်ရေးအချက်အလက်များ ဖယ်ရှားကာ အယ်ဒီတာ စစ်ဆေးပြီးမှသာ ထုတ်ပြန်ပါမည်။ ဆက်သွယ်ရန် အချက်အလက်ကို မထည့်လည်း ရပါသည်၊ ၎င်းကို ဘယ်တော့မှ ထုတ်ပြန်မည် မဟုတ်ပါ။</p>
<p lang="en">Share PDF research and reports (up to ${esc(lib.max_mb)} MB) on climate and environment in Myanmar. Files are scanned for viruses, hidden file details (author, software) are removed, and nothing is published until an editor checks it. Your contact is optional and is never published.</p>
</div>
<p id="upload-nojs" class="card">JavaScript is needed to upload. / ဖိုင်တင်ရန် JavaScript လိုအပ်ပါသည်။</p>
<form id="upload-form" class="card upload" hidden data-url="${esc(project.supabase.url)}" data-key="${esc(project.supabase.publishable_key)}" data-max-mb="${esc(lib.max_mb)}">
<label>PDF ဖိုင် / PDF file *<input name="file" type="file" accept="application/pdf,.pdf" required></label>
<label>ခေါင်းစဉ် / Title *<input name="title" required minlength="3" maxlength="300"></label>
<label>ရေးသားသူ သို့မဟုတ် အဖွဲ့အစည်း / Author or organization *<input name="author_org" required minlength="2" maxlength="300"></label>
<label>ခုနှစ် / Year *<input name="year" type="number" required min="1900" max="${year + 1}" value="${year}"></label>
<label>ဘာသာ / Language *<select name="language" required>${langOptions(lib.languages, "—")}</select></label>
<label>ခေါင်းစဉ်အမျိုးအစား / Topic<select name="topic">${options(lib.topics, "—")}</select></label>
<label>ဒေသ / Region<select name="region">${options(lib.regions, "—")}</select></label>
<label>အကျဉ်းချုပ် / Short description *<textarea name="description" required minlength="10" maxlength="2000" rows="4"></textarea></label>
<label>မူရင်း လင့်ခ် / Original source link<input name="source_url" type="url" placeholder="https://"></label>
<label>ဆက်သွယ်ရန် (မထည့်လည်းရ၊ မထုတ်ပြန်ပါ) / Your contact (optional, never published)<input name="uploader_contact" maxlength="200" autocomplete="off"></label>
<label class="hp" aria-hidden="true">Website<input name="website" tabindex="-1" autocomplete="off"></label>
<progress id="upload-progress" hidden></progress>
<button type="submit" class="primary">တင်မည် / Upload</button>
<div id="upload-status" class="status" role="status" aria-live="polite"></div>
</form>
<script src="upload.js" defer></script>`;
}

function serviceWorker(bulletins, project) {
  const recent = bulletins.slice(0, project.offline_cache_days ?? 7);
  const precache = ["./", "style.css", "share.js", "archive.html", "about.html", "bulletin/latest.txt",
    ...recent.map((b) => `bulletin/${b.date}.html`),
    ...recent.filter((b) => b.audio?.status === "ok").map((b) => b.audio.path)];
  const version = bulletins[0]?.generated_at ?? new Date().toISOString();
  return `// Generated. Caches the latest bulletins and their audio for offline use.
const CACHE = "ft-${version.replace(/[^0-9]/g, "")}";
const PRECACHE = ${JSON.stringify(precache)};
self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => Promise.allSettled(PRECACHE.map((u) => c.add(new Request(u, { cache: "reload" }))))).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET" || new URL(req.url).origin !== location.origin) return;
  const isPage = req.mode === "navigate" || req.url.endsWith(".html") || req.url.endsWith(".txt") || req.url.endsWith(".json");
  if (isPage) {
    // Network first so readers get today's bulletin; cache when offline.
    e.respondWith(fetch(req).then((res) => { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); return res; }).catch(() => caches.match(req).then((r) => r || caches.match("./"))));
  } else {
    e.respondWith(caches.match(req).then((r) => r || fetch(req)));
  }
});
`;
}

export function buildSite({ config = loadConfig(), outDir = rootPath("dist"), bulletins = loadBulletins(), libraryItems = readJsonIfExists("data/library.json", []) } = {}) {
  const { project } = config;
  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(path.join(outDir, "bulletin"), { recursive: true });
  const write = (rel, content) => writeFileSync(path.join(outDir, rel), content);
  const here = path.dirname(fileURLToPath(import.meta.url));

  for (const f of ["style.css", "share.js", "upload.js", "library.js", "editor.js"]) {
    copyFileSync(path.join(here, f), path.join(outDir, f));
  }

  const latest = bulletins[0];
  write("index.html", layout({
    project, base: "./", title: `${project.name} — ${latest?.date ?? ""}`,
    body: latest ? bulletinBody(latest, project, "./") : `<p>No bulletin has been published yet.</p>`,
  }));

  for (const b of bulletins) {
    write(`bulletin/${b.date}.html`, layout({ project, base: "../", title: `${project.name} — ${b.date}`, body: bulletinBody(b, project, "../") }));
    write(`bulletin/${b.date}.txt`, plainText(b, project));
    write(`bulletin/${b.date}.json`, JSON.stringify(publicJson(b), null, 2));
    if (b.audio?.status === "ok" && existsSync(rootPath(b.audio.path))) {
      mkdirSync(path.join(outDir, "audio"), { recursive: true });
      copyFileSync(rootPath(b.audio.path), path.join(outDir, b.audio.path));
    }
  }
  if (latest) {
    write("bulletin/latest.txt", plainText(latest, project));
    write("bulletin/latest.json", JSON.stringify(publicJson(latest), null, 2));
  }

  const list = bulletins.map((b) => `<li><a href="bulletin/${b.date}.html">${b.date}</a> — ${esc(b.text.en.short)}</li>`).join("");
  write("archive.html", layout({ project, base: "./", title: `Archive — ${project.name}`, body: `<h1><span lang="my">မှတ်တမ်း</span> · <span lang="en">Archive</span></h1><ul class="archive">${list || "<li>None yet.</li>"}</ul>` }));
  write("about.html", layout({ project, base: "./", lang: "en", title: `About & sources — ${project.name}`, body: aboutBody(project, config) }));
  write("library.html", layout({ project, base: "./", title: `Library — ${project.name}`, body: `${libraryBody(project, libraryItems)}<script src="library.js" defer></script>` }));
  write("upload.html", layout({ project, base: "./", title: `Upload — ${project.name}`, body: uploadBody(project) }));
  // Editor pages (sign-in required; not indexed by search engines).
  mkdirSync(path.join(outDir, "editor"), { recursive: true });
  write("editor/index.html", editorPage(project));
  write("bulletin/index.json", JSON.stringify(bulletins.map((b) => b.date)));
  write("feed.xml", rss(bulletins, project));
  write("sw.js", serviceWorker(bulletins, project));
  write("manifest.webmanifest", JSON.stringify({
    name: project.name, short_name: project.name, start_url: "./", display: "standalone",
    background_color: "#fbfaf7", theme_color: "#b4532a", lang: "my", description: project.tagline_en,
  }));
  write(".nojekyll", "");
  return { pages: bulletins.length, outDir };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const r = buildSite();
  console.log(`Built ${r.pages} bulletin page(s) into ${r.outDir}`);
}
