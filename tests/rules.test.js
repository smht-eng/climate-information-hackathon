import { test } from "node:test";
import assert from "node:assert/strict";
import { testConfig } from "./helpers.js";
import { buildFacts } from "../src/rules/engine.js";

const config = testConfig();
const today = "2026-04-20";
const dates = ["2026-04-20", "2026-04-21", "2026-04-22"];

function forecastResult(perTown) {
  const values = {};
  for (const [id, { ecmwf, gfs }] of Object.entries(perTown)) {
    values[id] = { dates, models: { ecmwf_ifs025: ecmwf, gfs_seamless: gfs } };
  }
  return { status: "ok", source_name: "Open-Meteo", dataset: "x", url: "u", fetched_at: "t", data_valid_time: "d", values };
}
const day = (o = {}) => ({
  temperature_2m_max: [30, 30, 30], temperature_2m_min: [20, 20, 20], apparent_temperature_max: [32, 32, 32],
  precipitation_sum: [0, 0, 0], precipitation_probability_max: [10, 10, 10], wind_gusts_10m_max: [10, 10, 10], ...o,
});
const opts = { today, now: new Date("2026-04-20T00:00:00Z"), baselines: {}, floodThresholds: null };

test("calm day: no hazards, overview present", () => {
  const facts = buildFacts({ openmeteo_forecast: forecastResult({ myitkyina: { ecmwf: day(), gfs: day() }, bhamo: { ecmwf: day(), gfs: day() } }) }, config, opts);
  assert.equal(facts.hazards.length, 0);
  assert.equal(facts.overview.hottest.max_temp_c, 30);
});

test("heat danger with both models -> high confidence", () => {
  const hot = day({ apparent_temperature_max: [46, 41, 30] });
  const facts = buildFacts({ openmeteo_forecast: forecastResult({ myitkyina: { ecmwf: hot, gfs: hot }, bhamo: { ecmwf: day(), gfs: day() } }) }, config, opts);
  assert.equal(facts.hazards.length, 1);
  const h = facts.hazards[0];
  assert.equal(h.level, "heat_danger");
  assert.equal(h.confidence, "high");
  assert.equal(h.values.apparent_max_c, 46);
});

test("no heat wave when it is only mildly warm for the season", () => {
  const baselines = { myitkyina: { "04-20": { tmax_mean: 21, tmax_p90: 23 }, "04-21": { tmax_mean: 21, tmax_p90: 23 }, "04-22": { tmax_mean: 21, tmax_p90: 23 } } };
  const warm = day({ temperature_2m_max: [26, 26, 26] });
  const facts = buildFacts({ openmeteo_forecast: forecastResult({ myitkyina: { ecmwf: warm, gfs: warm }, bhamo: { ecmwf: day(), gfs: day() } }) }, config, { ...opts, baselines });
  assert.equal(facts.hazards.length, 0);
});

test("heavy rain in only one model -> medium confidence", () => {
  const facts = buildFacts({
    openmeteo_forecast: forecastResult({
      myitkyina: { ecmwf: day({ precipitation_sum: [120, 0, 0] }), gfs: day({ precipitation_sum: [20, 0, 0] }) },
      bhamo: { ecmwf: day(), gfs: day() },
    }),
  }, config, opts);
  const h = facts.hazards[0];
  assert.equal(h.level, "rain_very_heavy");
  assert.equal(h.confidence, "medium");
  assert.equal(h.values.rain_mm, 120);
});

test("heat wave uses the location's p90 baseline", () => {
  const baselines = { myitkyina: { "04-20": { tmax_mean: 33, tmax_p90: 36 }, "04-21": { tmax_mean: 33, tmax_p90: 36 }, "04-22": { tmax_mean: 33, tmax_p90: 36 } } };
  const hot = day({ temperature_2m_max: [38, 39, 38] });
  const facts = buildFacts({ openmeteo_forecast: forecastResult({ myitkyina: { ecmwf: hot, gfs: hot }, bhamo: { ecmwf: day(), gfs: day() } }) }, config, { ...opts, baselines });
  const hw = facts.hazards.find((h) => h.level === "heatwave");
  assert.ok(hw);
  assert.equal(hw.values.above_normal_c, 5);
  assert.equal(hw.values.days, 3);
});

test("flood levels from percentiles; ensemble p75 sets confidence", () => {
  const floodThresholds = { points: { ayeyarwady_myitkyina: { p90: 100, p95: 200, p99: 300 } } };
  const flood = {
    status: "ok", source_name: "GloFAS", dataset: "x", url: "u", fetched_at: "t", data_valid_time: "d",
    values: { ayeyarwady_myitkyina: { dates: ["2026-04-20", "2026-04-21"], river_discharge: [150, 250], river_discharge_max: [150, 250], river_discharge_p75: [160, 260] } },
  };
  const facts = buildFacts({ openmeteo_flood: flood }, config, { ...opts, floodThresholds });
  assert.equal(facts.hazards.length, 1);
  assert.equal(facts.hazards[0].level, "flood_warning");
  assert.equal(facts.hazards[0].confidence, "high");
  assert.equal(facts.hazards[0].day, "2026-04-21");
});

test("smoke: unhealthy PM2.5 on both days -> high", () => {
  const air = {
    status: "ok", source_name: "CAMS", dataset: "x", url: "u", fetched_at: "t", data_valid_time: "d",
    values: {
      myitkyina: { daily: [{ date: "2026-04-20", pm25_mean: 80, pm25_max: 120, aqi_max: 180 }, { date: "2026-04-21", pm25_mean: 70, pm25_max: 90, aqi_max: 160 }] },
      bhamo: { daily: [{ date: "2026-04-20", pm25_mean: 20, pm25_max: 30, aqi_max: 60 }] },
    },
  };
  const facts = buildFacts({ openmeteo_air: air }, config, opts);
  assert.equal(facts.hazards.length, 1);
  assert.equal(facts.hazards[0].level, "smoke_unhealthy");
  assert.equal(facts.hazards[0].confidence, "high");
});

test("earthquakes: small far quake ignored, nearby M3.8 reported", () => {
  const usgs = {
    status: "ok", source_name: "USGS", dataset: "x", url: "u", fetched_at: "t", data_valid_time: "d",
    values: { events: [
      { id: "a", mag: 3.8, lat: 25.5, lon: 97.5, depth_km: 10, time: "2026-04-19T12:00:00.000Z", url: "https://usgs/a" },
      { id: "b", mag: 3.9, lat: 18.0, lon: 95.0, depth_km: 10, time: "2026-04-19T12:00:00.000Z", url: "https://usgs/b" },
    ] },
  };
  const facts = buildFacts({ usgs }, config, opts);
  assert.equal(facts.hazards.length, 1);
  assert.equal(facts.hazards[0].location.id, "myitkyina");
});

test("most serious hazard comes first", () => {
  const hot = day({ apparent_temperature_max: [41, 30, 30], precipitation_sum: [110, 0, 0] });
  const facts = buildFacts({ openmeteo_forecast: forecastResult({ myitkyina: { ecmwf: hot, gfs: hot }, bhamo: { ecmwf: day(), gfs: day() } }) }, config, opts);
  assert.deepEqual(facts.hazards.map((h) => h.level), ["rain_very_heavy", "heat_caution"]);
});

test("failed sources are listed and skipped", () => {
  const facts = buildFacts({ usgs: { status: "unavailable", source_name: "USGS", error: "timeout" } }, config, opts);
  assert.equal(facts.sources_unavailable.length, 1);
  assert.equal(facts.hazards.length, 0);
});
