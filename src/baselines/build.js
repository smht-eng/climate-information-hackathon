// Monthly job: climate baselines (ERA5 via Open-Meteo Historical Weather) and
// river flood percentiles (GloFAS reanalysis via Open-Meteo Flood API).
//
//   node src/baselines/build.js            # both
//   node src/baselines/build.js climate    # only climate baselines
//   node src/baselines/build.js flood      # only flood percentiles

import { mkdirSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { loadConfig, rootPath, readJsonIfExists } from "../lib/config.js";
import { httpGetJson } from "../lib/http.js";

const percentile = (sorted, p) => {
  if (!sorted.length) return null;
  const idx = (p / 100) * (sorted.length - 1);
  const lo = Math.floor(idx), hi = Math.ceil(idx);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo);
};
const mean = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);
const round1 = (x) => (x == null ? null : Math.round(x * 10) / 10);

// Day-of-year index ignoring leap days, so "MM-DD" windows wrap cleanly.
const MONTH_DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
function doy(mmdd) {
  const [m, d] = mmdd.split("-").map(Number);
  return MONTH_DAYS.slice(0, m - 1).reduce((a, b) => a + b, 0) + Math.min(d, MONTH_DAYS[m - 1]) - 1;
}

export function climateBaseline(daily, windowDays) {
  const byDoy = Array.from({ length: 365 }, () => ({ t: [], p: [] }));
  daily.time.forEach((date, i) => {
    const k = doy(date.slice(5));
    if (daily.temperature_2m_max[i] != null) byDoy[k].t.push(daily.temperature_2m_max[i]);
    if (daily.precipitation_sum[i] != null) byDoy[k].p.push(daily.precipitation_sum[i]);
  });
  const out = {};
  for (let m = 1; m <= 12; m++) {
    const days = m === 2 ? 29 : MONTH_DAYS[m - 1];
    for (let d = 1; d <= days; d++) {
      const mmdd = `${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
      const k = doy(mmdd);
      const t = [], p = [];
      for (let w = -windowDays; w <= windowDays; w++) {
        const b = byDoy[(k + w + 365) % 365];
        t.push(...b.t);
        p.push(...b.p);
      }
      t.sort((a, b) => a - b);
      p.sort((a, b) => a - b);
      out[mmdd] = {
        tmax_mean: round1(mean(t)),
        tmax_p90: round1(percentile(t, 90)),
        precip_mean: round1(mean(p)),
        precip_p90: round1(percentile(p, 90)),
      };
    }
  }
  return out;
}

async function buildClimate({ project, locations }) {
  mkdirSync(rootPath("data/baselines"), { recursive: true });
  const { start_year, end_year, window_days } = project.baselines;
  for (const town of locations.towns) {
    const p = new URLSearchParams({
      latitude: town.lat, longitude: town.lon,
      start_date: `${start_year}-01-01`, end_date: `${end_year}-12-31`,
      daily: "temperature_2m_max,precipitation_sum",
      timezone: project.timezone,
    });
    const body = await httpGetJson(`https://archive-api.open-meteo.com/v1/archive?${p}`, { timeoutMs: 120000 });
    const baseline = climateBaseline(body.daily, window_days);
    writeFileSync(rootPath(`data/baselines/${town.id}.json`), JSON.stringify(baseline));
    console.log(`climate baseline: ${town.id}`);
  }
}

// GloFAS cells are ~0.05°. Test the 3x3 neighbourhood of each river point and
// keep the cell with the highest mean discharge (that's the modelled river).
// Grid offsets from -radius to +radius in 0.05° steps (default 3x3).
export function snapOffsets(radius = 0.05) {
  const n = Math.round(radius / 0.05);
  return Array.from({ length: 2 * n + 1 }, (_, i) => round1x((i - n) * 0.05));
}

export function floodPercentiles(discharge) {
  const s = discharge.filter((x) => x != null).sort((a, b) => a - b);
  return { p90: round1(percentile(s, 90)), p95: round1(percentile(s, 95)), p99: round1(percentile(s, 99)), mean: round1(mean(s)), n: s.length };
}

// Median daily flow for each calendar month ("01".."12").
export function monthlyMedians(dates, discharge) {
  const byMonth = {};
  dates.forEach((d, i) => {
    if (discharge[i] == null) return;
    (byMonth[d.slice(5, 7)] ??= []).push(discharge[i]);
  });
  return Object.fromEntries(Object.entries(byMonth).sort().map(([m, v]) => [m, round1(percentile(v.sort((a, b) => a - b), 50))]));
}

async function buildFlood({ project, locations }, only = null) {
  const end = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
  const snapStart = new Date(Date.now() - 366 * 86400000).toISOString().slice(0, 10);
  const opts = { timeoutMs: 180000, retries: 4 };
  // Keep existing points when recomputing only some of them.
  const existing = only ? readJsonIfExists("data/flood-thresholds.json", { points: {} }) : { points: {} };
  const points = { ...existing.points };
  const rivers = locations.rivers.filter((r) => !only || r.id === only || r.group === only);
  for (const river of rivers) {
    // 1) Snap: one year of history for the neighbourhood (cheap request).
    const cells = [];
    const offsets = snapOffsets(river.snap_radius);
    for (const dy of offsets) for (const dx of offsets) cells.push([round1x(river.lat + dy), round1x(river.lon + dx)]);
    const snap = new URLSearchParams({
      latitude: cells.map((c) => c[0]).join(","),
      longitude: cells.map((c) => c[1]).join(","),
      daily: "river_discharge",
      start_date: snapStart,
      end_date: end,
    });
    const snapBody = await httpGetJson(`https://flood-api.open-meteo.com/v1/flood?${snap}`, opts);
    let best = null;
    for (const loc of Array.isArray(snapBody) ? snapBody : [snapBody]) {
      const m = floodPercentiles(loc.daily.river_discharge).mean;
      if (!best || m > best.mean) best = { lat: loc.latitude, lon: loc.longitude, mean: m };
    }
    // 2) Full reanalysis record for the chosen cell only.
    const full = new URLSearchParams({
      latitude: best.lat, longitude: best.lon, daily: "river_discharge",
      start_date: project.flood.history_start, end_date: end,
    });
    const body = await httpGetJson(`https://flood-api.open-meteo.com/v1/flood?${full}`, opts);
    const stats = floodPercentiles(body.daily.river_discharge);
    points[river.id] = { lat: best.lat, lon: best.lon, ...stats, monthly_median: monthlyMedians(body.daily.time, body.daily.river_discharge) };
    console.log(`flood percentiles: ${river.id} at ${best.lat},${best.lon} mean ${stats.mean} p95 ${stats.p95}`);
  }
  mkdirSync(rootPath("data"), { recursive: true });
  writeFileSync(
    rootPath("data/flood-thresholds.json"),
    JSON.stringify({ computed_at: new Date().toISOString(), period: `${project.flood.history_start} to ${end}`, source: "GloFAS v4 reanalysis via Open-Meteo Flood API", points }, null, 2),
  );
}
const round1x = (x) => Math.round(x * 1000) / 1000;

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const what = process.argv[2] ?? "all";
  const config = loadConfig();
  // `flood <id|group>` recomputes only that point or group (e.g. `flood mekong`).
  if (what === "all" || what === "flood") await buildFlood(config, process.argv[3] ?? null);
  if (what === "all" || what === "climate") await buildClimate(config);
}
