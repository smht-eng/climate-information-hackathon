// Rules engine: turns raw source results into one structured "facts" object
// for the day. The writer only ever sees this object, so every number in the
// bulletin must come from here. Values are rounded here, once.

import { addDays, haversineKm } from "../lib/time.js";
import { readJsonIfExists } from "../lib/config.js";

const r0 = (x) => (x == null ? null : Math.round(x));
const r1 = (x) => (x == null ? null : Math.round(x * 10) / 10);

// Higher rank = more serious. Used to order hazards (lead with the worst).
const RANK = {
  flood_severe: 5, earthquake_major: 5, gdacs_red: 5, cyclone_red: 5,
  heat_danger: 4, rain_very_heavy: 4, flood_warning: 4, smoke_very_unhealthy: 4, earthquake_strong: 4, gdacs_orange: 4, cyclone_orange: 4,
  cyclone_green: 3,
  heatwave: 3, flood_watch: 3, smoke_unhealthy: 3, earthquake: 3, wind_damaging: 3,
  heat_caution: 2, rain_heavy: 2, gdacs_green: 2,
};

function place(loc) {
  const p = { id: loc.id, name_en: loc.name_en, name_my: loc.name_my, state_en: loc.state_en, state_my: loc.state_my };
  if (loc.country_en) Object.assign(p, { country_en: loc.country_en, country_my: loc.country_my, next_to: loc.next_to });
  if (loc.short_en) Object.assign(p, { short_en: loc.short_en, short_my: loc.short_my });
  return p;
}

// --- Heat and rain (Open-Meteo forecast, two models) -----------------------

function levelFor(value, steps) {
  // steps: [[threshold, level], ...] from most to least serious
  if (value == null) return null;
  for (const [t, level] of steps) if (value >= t) return level;
  return null;
}

function modelAgreement(mainVal, checkVal, steps) {
  const a = levelFor(mainVal, steps);
  const b = levelFor(checkVal, steps);
  if (!a && !b) return null;
  // Report the main model's level if it crosses; otherwise the check model's.
  const level = a ?? b;
  return { level, confidence: a && b ? "high" : "medium", main_crosses: !!a };
}

// places: Myanmar towns, or neighbours (regional: true -> no heat caution,
// no heat wave, no TMD cross-check; those are for Myanmar towns only).
function heatAndRain(forecast, ctx, places = ctx.locations.towns, { regional = false } = {}) {
  const { thresholds, project, today, tmdRainTowns } = ctx;
  const [main, check] = project.forecast.models;
  const days = [today, addDays(today, 1)];
  const out = [];
  const heatSteps = [
    [thresholds.heat.danger_apparent_max_c, "heat_danger"],
    ...(regional ? [] : [[thresholds.heat.caution_apparent_max_c, "heat_caution"]]),
  ];
  const rainSteps = [
    [thresholds.rain.very_heavy_mm, "rain_very_heavy"],
    [thresholds.rain.heavy_mm, "rain_heavy"],
  ];
  const windSteps = [[thresholds.wind?.damaging_gust_kmh ?? 75, "wind_damaging"]];
  for (const town of places) {
    const v = forecast.values[town.id];
    if (!v) continue;
    const M = v.models[main];
    const C = v.models[check] ?? {};
    for (const day of days) {
      const i = v.dates.indexOf(day);
      if (i < 0) continue;
      const wind = modelAgreement(M.wind_gusts_10m_max?.[i], C.wind_gusts_10m_max?.[i], windSteps);
      if (wind) {
        out.push({
          type: "wind", level: wind.level, confidence: wind.confidence, day,
          location: place(town),
          values: { gust_kmh: r0(wind.main_crosses ? M.wind_gusts_10m_max[i] : C.wind_gusts_10m_max[i]) },
          model: wind.main_crosses ? main : check,
        });
      }
      const heat = modelAgreement(M.apparent_temperature_max?.[i], C.apparent_temperature_max?.[i], heatSteps);
      if (heat) {
        out.push({
          type: "heat", level: heat.level, confidence: heat.confidence, day,
          location: place(town),
          values: {
            apparent_max_c: r0(heat.main_crosses ? M.apparent_temperature_max[i] : C.apparent_temperature_max[i]),
            max_temp_c: r0(M.temperature_2m_max?.[i]),
          },
          model: heat.main_crosses ? main : check,
        });
      }
      const rain = modelAgreement(M.precipitation_sum?.[i], C.precipitation_sum?.[i], rainSteps);
      if (rain) {
        let confidence = rain.confidence;
        const crossChecked = !regional && confidence === "medium" && tmdRainTowns.has(town.id);
        if (crossChecked) confidence = "high";
        out.push({
          type: "rain", level: rain.level, confidence, day,
          location: place(town),
          values: {
            rain_mm: r0(rain.main_crosses ? M.precipitation_sum[i] : C.precipitation_sum[i]),
            rain_chance_pct: r0(M.precipitation_probability_max?.[i]),
          },
          model: rain.main_crosses ? main : check,
          cross_check: crossChecked ? "tmd_warning" : undefined,
        });
      }
    }
    // Heat wave: max temp above the location's p90 baseline on N+ consecutive forecast days.
    const baseline = regional ? null : ctx.baselines[town.id];
    if (baseline) {
      const need = thresholds.heat.heatwave_consecutive_days;
      const above = (model) =>
        v.dates.map((d, i) => {
          const b = baseline[d.slice(5)];
          const t = model.temperature_2m_max?.[i];
          return b && t != null && t > b.tmax_p90 && t >= (thresholds.heat.heatwave_min_max_c ?? 35);
        });
      const run = (flags) => {
        let best = 0, cur = 0;
        for (const f of flags) { cur = f ? cur + 1 : 0; best = Math.max(best, cur); }
        return best;
      };
      const mainRun = run(above(M));
      const checkRun = run(above(C));
      if (mainRun >= need || checkRun >= need) {
        const b = baseline[today.slice(5)];
        const t = M.temperature_2m_max?.[v.dates.indexOf(today)];
        out.push({
          type: "heat", level: "heatwave",
          confidence: mainRun >= need && checkRun >= need ? "high" : "medium",
          day: today, location: place(town),
          values: {
            max_temp_c: r0(t),
            normal_max_c: r0(b?.tmax_mean),
            above_normal_c: t != null && b ? r0(t - b.tmax_mean) : null,
            days: Math.max(mainRun, checkRun),
          },
          model: mainRun >= need ? main : check,
        });
      }
    }
  }
  return out;
}

// --- Flood (GloFAS percentiles + GDACS floods) -----------------------------

function floods(flood, ctx) {
  const { locations, thresholds, floodThresholds } = ctx;
  const out = [];
  const notes = [];
  for (const river of locations.rivers) {
    const v = flood.values[river.id];
    const t = floodThresholds?.points?.[river.id];
    if (!v) continue;
    if (!t) { notes.push(`No flood baseline yet for ${river.name_en}`); continue; }
    const p = (n) => t[`p${n}`];
    const steps = [
      [p(thresholds.flood.severe_percentile), "flood_severe"],
      [p(thresholds.flood.warning_percentile), "flood_warning"],
      [p(thresholds.flood.watch_percentile), "flood_watch"],
    ];
    let worst = null;
    v.dates.forEach((day, i) => {
      const main = v.river_discharge[i];
      const level = levelFor(main, steps);
      if (!level) return;
      if (!worst || RANK[level] > RANK[worst.level]) {
        // Ensemble upper quartile also above the same threshold -> high confidence.
        const ens = levelFor(v.river_discharge_p75?.[i], steps);
        worst = { level, day, discharge: main, confidence: ens && RANK[ens] >= RANK[level] ? "high" : "medium" };
      }
    });
    if (worst) {
      const pct = { flood_severe: thresholds.flood.severe_percentile, flood_warning: thresholds.flood.warning_percentile, flood_watch: thresholds.flood.watch_percentile }[worst.level];
      out.push({
        type: "flood", level: worst.level, confidence: worst.confidence, day: worst.day,
        location: place(river),
        values: { discharge_m3s: r0(worst.discharge), threshold_m3s: r0(p(pct)), percentile: pct },
      });
    }
  }
  return { hazards: out, notes };
}

// --- Smoke / haze (CAMS) ---------------------------------------------------

function smoke(air, ctx) {
  const { locations, thresholds, today } = ctx;
  const steps = [
    [thresholds.smoke.very_unhealthy_pm25, "smoke_very_unhealthy"],
    [thresholds.smoke.unhealthy_pm25, "smoke_unhealthy"],
  ];
  const out = [];
  for (const town of locations.towns) {
    const daily = air.values[town.id]?.daily ?? [];
    const d0 = daily.find((d) => d.date === today);
    const d1 = daily.find((d) => d.date === addDays(today, 1));
    const l0 = levelFor(d0?.pm25_mean, steps);
    const l1 = levelFor(d1?.pm25_mean, steps);
    if (!l0 && !l1) continue;
    const useToday = l0 && (!l1 || RANK[l0] >= RANK[l1]);
    const d = useToday ? d0 : d1;
    out.push({
      type: "smoke", level: useToday ? l0 : l1,
      // One model (CAMS): high only when the bad air lasts both days.
      confidence: l0 && l1 ? "high" : "medium",
      day: d.date, location: place(town),
      values: { pm25_mean: r0(d.pm25_mean), pm25_max: r0(d.pm25_max), us_aqi_max: r0(d.aqi_max) },
    });
  }
  return out;
}

// --- Earthquakes (USGS) ----------------------------------------------------

function earthquakes(usgs, ctx) {
  const { locations, thresholds, now } = ctx;
  const t = thresholds.earthquake;
  const since = now.getTime() - 24 * 3600 * 1000;
  const out = [];
  for (const e of usgs.values.events) {
    if (new Date(e.time).getTime() < since) continue;
    let nearest = null;
    for (const town of locations.towns) {
      const km = haversineKm(e.lat, e.lon, town.lat, town.lon);
      if (!nearest || km < nearest.km) nearest = { town, km };
    }
    const nearTown = nearest && nearest.km <= t.near_town_km;
    if (e.mag < t.min_magnitude && !(nearTown && e.mag >= t.near_town_min_magnitude)) continue;
    const level = e.mag >= 6 ? "earthquake_major" : e.mag >= 5 ? "earthquake_strong" : "earthquake";
    out.push({
      type: "earthquake", level, confidence: "high", day: e.time.slice(0, 10),
      location: nearest ? place(nearest.town) : null,
      values: { magnitude: r1(e.mag), distance_km: r0(nearest?.km), depth_km: r0(e.depth_km), time_utc: e.time },
      link: e.url,
    });
  }
  return out;
}

// --- GDACS -----------------------------------------------------------------

function nearestTown(lat, lon, towns) {
  let best = null;
  for (const t of towns) {
    const km = haversineKm(lat, lon, t.lat, t.lon);
    if (!best || km < best.km) best = { town: t, km };
  }
  return best;
}

// Returns { local: hazards inside Myanmar, regional: events in the wider area }.
function gdacsEvents(gdacs, ctx) {
  const { thresholds, locations } = ctx;
  const local = [];
  const regional = [];
  for (const e of gdacs.values.events) {
    const inMyanmar = e.in_region || e.affects_myanmar;
    const near = nearestTown(e.lat, e.lon, locations.towns);
    const base = {
      level: `gdacs_${String(e.alertlevel).toLowerCase()}`, confidence: "high",
      day: e.from?.slice(0, 10), link: e.url,
      values: {
        event_type: e.type_name, alert: e.alertlevel, name: e.name, country: e.country,
        severity: e.severity, distance_km: r0(near?.km), nearest_town_en: near?.town.name_en, nearest_town_my: near?.town.name_my,
      },
    };
    if (e.type === "TC") {
      // Every tropical cyclone in the regional box is worth knowing about.
      const close = near && near.km <= (thresholds.cyclone?.near_km ?? 800);
      regional.push({ ...base, type: "cyclone", level: `cyclone_${String(e.alertlevel).toLowerCase()}`, location: null, near_myanmar: !!close });
      if (inMyanmar) local.push({ ...base, type: "cyclone", level: `cyclone_${String(e.alertlevel).toLowerCase()}`, location: near ? place(near.town) : null });
      continue;
    }
    const big = thresholds.gdacs.alert_levels.includes(e.alertlevel);
    if (inMyanmar && (big || (thresholds.gdacs.include_green_floods && e.type === "FL"))) {
      local.push({ ...base, type: "gdacs", location: null });
    } else if (!inMyanmar && big) {
      regional.push({ ...base, type: "gdacs", location: null });
    }
  }
  return { local, regional };
}

// --- Mekong status (flow vs. normal for this month) --------------------------

function riverStatus(flood, ctx) {
  const { locations, thresholds, floodThresholds, today } = ctx;
  const s = thresholds.river_status ?? { much_lower: 0.5, lower: 0.8, higher: 1.25, much_higher: 1.75 };
  const out = [];
  for (const river of locations.rivers.filter((r) => r.group === "mekong")) {
    const v = flood.values[river.id];
    const median = floodThresholds?.points?.[river.id]?.monthly_median?.[today.slice(5, 7)];
    const i = v?.dates.indexOf(today) ?? -1;
    if (!v || i < 0 || !median) continue;
    const q = v.river_discharge[i];
    const ratio = q / median;
    const status = ratio < s.much_lower ? "much_lower" : ratio < s.lower ? "lower" : ratio > s.much_higher ? "much_higher" : ratio > s.higher ? "higher" : "normal";
    // Trend over the forecast: compare the last forecast day with today.
    const last = v.river_discharge[v.river_discharge.length - 1];
    const trend = last > q * 1.1 ? "rising" : last < q * 0.9 ? "falling" : "steady";
    out.push({
      location: place(river), status, trend,
      values: { discharge_m3s: r0(q), normal_m3s: r0(median), percent_of_normal: r0(ratio * 100) },
    });
  }
  return out;
}

// --- Main ------------------------------------------------------------------

export function buildFacts(results, config, { today, now = new Date(), baselines, floodThresholds } = {}) {
  const { project, locations, thresholds } = config;
  baselines ??= Object.fromEntries(locations.towns.map((t) => [t.id, readJsonIfExists(`data/baselines/${t.id}.json`)]).filter(([, b]) => b));
  floodThresholds ??= readJsonIfExists("data/flood-thresholds.json", null);

  const ok = (id) => results[id]?.status === "ok" ? results[id] : null;
  const tmd = ok("tmd");
  const tmdRainTowns = new Set();
  for (const w of tmd?.values.warnings ?? []) {
    if (!/heavy rain/i.test(`${w.title} ${w.description}`)) continue;
    for (const prov of project.tmd.border_provinces) {
      const text = `${w.title} ${w.description}`.toLowerCase();
      if (text.includes(prov.name.toLowerCase()) || /\bnorth|upper thailand/.test(text)) {
        for (const id of prov.towns ?? []) tmdRainTowns.add(id);
      }
    }
  }
  const ctx = { project, locations, thresholds, today, now, baselines, floodThresholds, tmdRainTowns };

  const hazards = [];
  const notes = [];
  if (ok("openmeteo_forecast")) hazards.push(...heatAndRain(ok("openmeteo_forecast"), ctx));
  if (ok("openmeteo_flood")) {
    const f = floods(ok("openmeteo_flood"), ctx);
    hazards.push(...f.hazards);
    notes.push(...f.notes);
  }
  if (ok("openmeteo_air")) hazards.push(...smoke(ok("openmeteo_air"), ctx));
  if (ok("usgs")) hazards.push(...earthquakes(ok("usgs"), ctx));
  const regionalRaw = [];
  if (ok("gdacs")) {
    const g = gdacsEvents(ok("gdacs"), ctx);
    hazards.push(...g.local);
    regionalRaw.push(...g.regional);
  }
  if (ok("regional_forecast")) {
    regionalRaw.push(...heatAndRain(ok("regional_forecast"), ctx, locations.neighbours ?? [], { regional: true }));
  }
  const mekong = ok("openmeteo_flood") ? riverStatus(ok("openmeteo_flood"), ctx) : [];

  // Keep only each location's worst level per hazard type, then sort.
  const finalize = (list) => {
    const best = new Map();
    for (const h of list) {
      const key = `${h.type}:${h.location?.id ?? h.link ?? h.level}`;
      const prev = best.get(key);
      const score = (x) => (RANK[x.level] ?? 1) * 10 + (x.confidence === "high" ? 1 : 0) - (x.day > today ? 0.5 : 0);
      if (!prev || score(h) > score(prev)) best.set(key, h);
    }
    return [...best.values()]
      .map((h) => ({ ...h, rank: RANK[h.level] ?? 1 }))
      .sort((a, b) =>
        b.rank - a.rank ||
        (b.confidence === "high") - (a.confidence === "high") ||
        String(a.day).localeCompare(String(b.day)));
  };
  const finalHazards = finalize(hazards);
  const regional = finalize(regionalRaw);

  // Calm-day overview: hottest and wettest town today (main model).
  let overview = null;
  const fc = ok("openmeteo_forecast");
  if (fc) {
    const main = project.forecast.models[0];
    let hottest = null, wettest = null;
    for (const town of locations.towns) {
      const v = fc.values[town.id];
      const i = v?.dates.indexOf(today) ?? -1;
      if (i < 0) continue;
      const t = v.models[main].temperature_2m_max?.[i];
      const p = v.models[main].precipitation_sum?.[i];
      if (t != null && (!hottest || t > hottest.v)) hottest = { v: t, town };
      if (p != null && (!wettest || p > wettest.v)) wettest = { v: p, town };
    }
    overview = {
      hottest: hottest && { location: place(hottest.town), max_temp_c: r0(hottest.v) },
      wettest: wettest && { location: place(wettest.town), rain_mm: r0(wettest.v) },
    };
  }

  const sources = Object.entries(results).map(([id, s]) => ({
    id, source_name: s.source_name, dataset: s.dataset, url: s.url,
    data_valid_time: s.data_valid_time, fetched_at: s.fetched_at, status: s.status,
    ...(s.error ? { error: s.error } : {}),
  }));

  return {
    date: today,
    region_en: "northern and eastern Myanmar",
    region_my: "မြန်မာနိုင်ငံ မြောက်ပိုင်းနှင့် အရှေ့ပိုင်း",
    hazards: finalHazards,
    overview,
    // Wider area: cyclones at sea, disasters and severe weather in neighbouring
    // countries, and Thai warnings for the border. Never mixed into `hazards`.
    regional: [
      ...regional,
      ...(tmd?.values.warnings ?? []).map((w) => ({
        type: "tmd_warning", level: "tmd_warning", confidence: "high", day: today, location: null,
        values: { title: w.title, valid_until: w.valid_until }, link: tmd.values.warnings_url, rank: 2,
      })),
    ],
    mekong,
    cross_checks: tmd ? { tmd_border_forecast: tmd.values.provinces.map((p) => ({ province: p.name, next_to: p.next_to, today: p.days.find((d) => d.date === today) ?? null })), tmd_warnings: tmd.values.warnings } : null,
    notes,
    sources_used: sources.filter((s) => s.status === "ok"),
    sources_unavailable: sources.filter((s) => s.status !== "ok"),
  };
}
