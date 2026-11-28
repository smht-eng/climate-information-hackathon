// One test per fetcher, using saved real responses from each source.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fixture, testConfig, meta } from "./helpers.js";
import * as forecast from "../src/fetchers/openmeteo-forecast.js";
import * as flood from "../src/fetchers/openmeteo-flood.js";
import * as air from "../src/fetchers/openmeteo-air.js";
import * as usgs from "../src/fetchers/usgs.js";
import * as gdacs from "../src/fetchers/gdacs.js";
import * as tmd from "../src/fetchers/tmd.js";

const config = testConfig();

const common = (r) => {
  for (const k of ["source_name", "dataset", "url", "fetched_at", "data_valid_time", "values", "status"]) {
    assert.ok(k in r, `missing ${k}`);
  }
  assert.equal(r.status, "ok");
};

test("Open-Meteo forecast: both models per town", () => {
  const r = forecast.parse(fixture("openmeteo-forecast.json"), config, meta);
  common(r);
  const m = r.values.myitkyina.models;
  assert.equal(m.ecmwf_ifs025.temperature_2m_max.length, 3);
  assert.equal(m.gfs_seamless.precipitation_sum.length, 3);
  assert.equal(typeof m.ecmwf_ifs025.apparent_temperature_max[0], "number");
  assert.match(r.dataset, /ECMWF IFS and NOAA GFS/);
  assert.match(forecast.buildUrl(config), /models=ecmwf_ifs025%2Cgfs_seamless/);
});

test("Open-Meteo forecast: wrong location count is an error, not silent data", () => {
  const one = { ...config, locations: { ...config.locations, towns: config.locations.towns.slice(0, 1) } };
  assert.throws(() => forecast.parse(fixture("openmeteo-forecast.json"), one, meta), /Expected 1/);
});

test("Open-Meteo flood (GloFAS): 7-day discharge", () => {
  const r = flood.parse(fixture("openmeteo-flood.json"), config, meta);
  common(r);
  const v = r.values.ayeyarwady_myitkyina;
  assert.equal(v.dates.length, 7);
  assert.ok(v.river_discharge[0] > 0);
});

test("Open-Meteo air quality (CAMS): daily PM2.5 mean and max", () => {
  const r = air.parse(fixture("openmeteo-air.json"), config, meta);
  common(r);
  const d = r.values.myitkyina.daily;
  assert.equal(d.length, 2);
  assert.ok(d[0].pm25_max >= d[0].pm25_mean);
  assert.equal(d[0].hours, 24);
});

test("USGS: only events inside the region box", () => {
  const r = usgs.parse(fixture("usgs.json"), config, meta);
  common(r);
  const box = config.project.bbox;
  for (const e of r.values.events) {
    assert.ok(e.lat >= box.south && e.lat <= box.north && e.lon >= box.west && e.lon <= box.east);
  }
  // The saved sample has events elsewhere in the world; none are in Myanmar.
  const raw = JSON.parse(fixture("usgs.json"));
  assert.ok(raw.features.length > r.values.events.length);
});

test("GDACS: keeps only events touching Myanmar or the wider regional box", () => {
  const r = gdacs.parse(fixture("gdacs.json"), config, meta);
  common(r);
  const w = config.project.regional_bbox;
  for (const e of r.values.events) {
    assert.ok(e.affects_myanmar || (e.lat >= w.south && e.lat <= w.north && e.lon >= w.west && e.lon <= w.east));
  }
  const fake = { features: [{ geometry: { coordinates: [97.4, 25.4] }, properties: { eventtype: "FL", eventid: 1, name: "Flood in Myanmar", alertlevel: "Orange", country: "Myanmar", affectedcountries: [{ iso3: "MMR" }], url: { report: "https://gdacs.example" } } }] };
  const r2 = gdacs.parse(fake, config, meta);
  assert.equal(r2.values.events.length, 1);
  assert.equal(r2.values.events[0].type_name, "flood");
});

test("TMD: border provinces and current border warnings", () => {
  const r = tmd.parse({ forecastXml: fixture("tmd-forecast7.xml"), warningsXml: fixture("tmd-storm.xml") }, config, meta);
  common(r);
  const names = r.values.provinces.map((p) => p.name).sort();
  assert.deepEqual(names, ["Chiang Rai", "Mae Hong Son", "Tak"]);
  const days = r.values.provinces[0].days;
  assert.equal(days.length, 7);
  assert.ok(days[0].date <= days[1].date, "days sorted");
  // The saved warnings are about southern Thailand: none should be kept.
  assert.equal(r.values.warnings.length, 0);
});

test("TMD: warning end date and border filter", () => {
  assert.equal(tmd.warningEndDate("During 28-30 November 2026, heavy rain"), "2026-11-30");
  const xml = `<rss><item><title>Heavy rain in the North</title><description>During 28-30 November 2026 heavy rain in Mae Hong Son.</description></item><item><title>Old</title><description>During 1-2 November 2026 heavy rain in the North.</description></item></rss>`;
  const w = tmd.parseWarnings(xml, "2026-11-28");
  assert.equal(w.length, 1);
  assert.equal(w[0].valid_until, "2026-11-30");
});
