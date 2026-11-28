// Mekong status, cyclones at sea, and severe weather across the border.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadConfig } from "../src/lib/config.js";
import { buildFacts } from "../src/rules/engine.js";
import { writeTemplate } from "../src/writer/template.js";
import { writeBulletin } from "../src/writer/index.js";
import { unknownNumbers } from "../src/writer/validate.js";
import { snapOffsets, monthlyMedians } from "../src/baselines/build.js";

const config = loadConfig();
const today = "2026-08-15";
const opts = { today, now: new Date("2026-08-15T00:00:00Z"), baselines: {} };
const ok = (values) => ({ status: "ok", source_name: "x", dataset: "x", url: "u", fetched_at: "t", data_valid_time: "d", values });

test("snap offsets follow the configured radius", () => {
  assert.deepEqual(snapOffsets(), [-0.05, 0, 0.05]);
  assert.equal(snapOffsets(0.15).length, 7);
});

test("monthly medians by calendar month", () => {
  const m = monthlyMedians(["2020-01-01", "2020-01-02", "2020-01-03", "2020-02-01"], [1, 2, 9, 5]);
  assert.deepEqual(m, { "01": 2, "02": 5 });
});

test("Mekong status: today's flow vs this month's median, with trend", () => {
  const floodThresholds = { points: { mekong_golden_triangle: { p90: 9000, p95: 10000, p99: 12000, monthly_median: { "08": 8000 } } } };
  const flood = ok({
    mekong_golden_triangle: { dates: ["2026-08-15", "2026-08-16", "2026-08-17"], river_discharge: [4000, 3800, 3500], river_discharge_max: [4000, 3800, 3500], river_discharge_p75: [4100, 3900, 3600] },
  });
  const facts = buildFacts({ openmeteo_flood: flood }, config, { ...opts, floodThresholds });
  assert.equal(facts.mekong.length, 1);
  const m = facts.mekong[0];
  assert.equal(m.status, "lower");
  assert.equal(m.trend, "falling");
  assert.equal(m.values.percent_of_normal, 50);
  assert.equal(facts.hazards.length, 0);
});

test("tropical cyclone at sea goes to regional, flagged near Myanmar when close", () => {
  const gdacs = ok({ events: [
    { id: "TC-1", type: "TC", type_name: "tropical cyclone", name: "Cyclone ABC", alertlevel: "Orange", country: "", from: "2026-08-15T00:00:00", lat: 16.0, lon: 92.0, in_region: false, affects_myanmar: false, severity: "Category 2", url: "https://gdacs/1" },
    { id: "TC-2", type: "TC", type_name: "tropical cyclone", name: "Typhoon XYZ", alertlevel: "Green", country: "Philippines", from: "2026-08-15T00:00:00", lat: 15.0, lon: 122.0, in_region: false, affects_myanmar: false, severity: "Category 1", url: "https://gdacs/2" },
  ] });
  const facts = buildFacts({ gdacs }, config, opts);
  assert.equal(facts.hazards.length, 0, "not a Myanmar hazard");
  assert.equal(facts.regional.length, 2);
  const abc = facts.regional.find((r) => r.values.name === "Cyclone ABC");
  assert.equal(abc.near_myanmar, true);
  assert.equal(abc.level, "cyclone_orange");
  assert.equal(facts.regional.find((r) => r.values.name === "Typhoon XYZ").near_myanmar, false);
  // The short text mentions a cyclone near Myanmar even on a calm day.
  const t = writeTemplate(facts);
  assert.match(t.en.short, /Cyclone ABC/);
});

test("very heavy rain across the border is regional, never a Myanmar hazard", () => {
  const dates = ["2026-08-15", "2026-08-16", "2026-08-17"];
  const day = (rain) => ({ temperature_2m_max: [30, 30, 30], temperature_2m_min: [22, 22, 22], apparent_temperature_max: [34, 34, 34], precipitation_sum: rain, precipitation_probability_max: [90, 90, 90], wind_gusts_10m_max: [20, 20, 20] });
  const values = Object.fromEntries(config.locations.neighbours.map((n) => [n.id, { dates, models: { ecmwf_ifs025: day([0, 0, 0]), gfs_seamless: day([0, 0, 0]) } }]));
  values.ruili = { dates, models: { ecmwf_ifs025: day([130, 10, 0]), gfs_seamless: day([110, 10, 0]) } };
  const facts = buildFacts({ regional_forecast: ok(values) }, config, opts);
  assert.equal(facts.hazards.length, 0);
  assert.equal(facts.regional.length, 1);
  assert.equal(facts.regional[0].level, "rain_very_heavy");
  assert.equal(facts.regional[0].location.country_en, "China (Yunnan)");
  const t = writeTemplate(facts);
  assert.match(t.en.long, /Nearby — Very heavy rain: Ruili \(China \(Yunnan\)\)/);
  assert.match(t.my.long, /အနီးနားဒေသ/);
});

test("damaging wind at a Myanmar town", () => {
  const dates = ["2026-08-15", "2026-08-16", "2026-08-17"];
  const day = (g) => ({ temperature_2m_max: [30, 30, 30], temperature_2m_min: [22, 22, 22], apparent_temperature_max: [34, 34, 34], precipitation_sum: [0, 0, 0], precipitation_probability_max: [0, 0, 0], wind_gusts_10m_max: g });
  const values = Object.fromEntries(config.locations.towns.map((t) => [t.id, { dates, models: { ecmwf_ifs025: day([20, 20, 20]), gfs_seamless: day([20, 20, 20]) } }]));
  values.hpa_an = { dates, models: { ecmwf_ifs025: day([90, 20, 20]), gfs_seamless: day([80, 20, 20]) } };
  const facts = buildFacts({ openmeteo_forecast: ok(values) }, config, opts);
  assert.equal(facts.hazards.length, 1);
  assert.equal(facts.hazards[0].level, "wind_damaging");
  assert.equal(facts.hazards[0].values.gust_kmh, 90);
});

test("busy day with Mekong and regional lines stays within limits and invents no numbers", async () => {
  const facts = {
    date: today,
    hazards: config.locations.towns.map((t, i) => ({ type: "rain", level: "rain_very_heavy", confidence: "high", day: today, location: { id: t.id, name_en: t.name_en, name_my: t.name_my }, values: { rain_mm: 100 + i }, rank: 4 })),
    overview: null,
    mekong: [{ location: { id: "m", name_en: "Mekong at the Golden Triangle", name_my: "ရွှေတြိဂံ" }, status: "higher", trend: "rising", values: { discharge_m3s: 9000, normal_m3s: 6000, percent_of_normal: 150 } }],
    regional: [{ type: "cyclone", level: "cyclone_orange", confidence: "high", day: today, location: null, values: { name: "Cyclone ABC", distance_km: 500, nearest_town_en: "Hpa-an", nearest_town_my: "ဘားအံ" }, near_myanmar: true, rank: 4 }],
    sources_unavailable: [],
  };
  const r = await writeBulletin(facts, { project: config.project, hasKey: false, log: () => {} });
  for (const lang of ["en", "my"]) {
    assert.deepEqual(unknownNumbers(r.texts[lang].long, facts), [], lang);
    assert.deepEqual(unknownNumbers(r.texts[lang].short, facts), [], lang);
  }
});
