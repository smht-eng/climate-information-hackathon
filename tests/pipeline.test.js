// The bulletin must still publish when any one source fails.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fixture, testConfig } from "./helpers.js";
import { createBulletin } from "../src/pipeline.js";
import { buildSite } from "../src/site/build.js";

const config = testConfig();
const today = "2026-11-28";

const ROUTES = [
  ["api.open-meteo.com", "openmeteo-forecast.json", "openmeteo_forecast"],
  ["flood-api.open-meteo.com", "openmeteo-flood.json", "openmeteo_flood"],
  ["air-quality-api.open-meteo.com", "openmeteo-air.json", "openmeteo_air"],
  ["earthquake.usgs.gov", "usgs.json", "usgs"],
  ["www.gdacs.org", "gdacs.json", "gdacs"],
  ["data.tmd.go.th", "tmd-forecast7.xml", "tmd"],
  ["www.tmd.go.th", "tmd-storm.xml", "tmd"],
];

const NEIGHBOUR_LAT = String(config.locations.neighbours[0].lat);

function fakeGet(failId = null) {
  return async (url) => {
    const u = new URL(url);
    const route = ROUTES.find(([h]) => h === u.host);
    if (!route) throw new Error(`unexpected URL ${url}`);
    // Same host for Myanmar and neighbour forecasts; tell them apart by latitude.
    const id = route[2] === "openmeteo_forecast" && u.searchParams.get("latitude").startsWith(NEIGHBOUR_LAT) ? "regional_forecast" : route[2];
    if (id === failId) throw new Error("simulated outage");
    return fixture(route[1]);
  };
}

const run = (failId) => createBulletin({ today, config, get: fakeGet(failId), audio: false, writeOpts: { hasKey: false }, log: () => {} });

const SOURCE_IDS = ["openmeteo_forecast", "openmeteo_flood", "openmeteo_air", "usgs", "gdacs", "tmd", "regional_forecast"];

test("all sources up: bulletin publishes with all sources", async () => {
  const b = await run(null);
  assert.equal(b.status, "published");
  assert.equal(b.sources.length, SOURCE_IDS.length);
  assert.equal(b.sources_unavailable.length, 0);
  assert.ok(b.text.en.short && b.text.my.short && b.text.en.long && b.text.my.long);
  assert.ok(Array.isArray(b.facts.regional) && Array.isArray(b.facts.mekong));
});

for (const id of SOURCE_IDS) {
  test(`bulletin still publishes when ${id} fails, and says so`, async () => {
    const b = await run(id);
    assert.equal(b.status, "published");
    assert.equal(b.sources.length, SOURCE_IDS.length - 1);
    assert.equal(b.sources_unavailable.length, 1);
    assert.match(b.sources_unavailable[0].error, /simulated outage/);
    assert.ok(b.text.en.short.length > 0 && b.text.my.short.length > 0);
  });
}

test("site builds from a bulletin, with feed, text and JSON versions", async () => {
  const b = await run("usgs");
  const out = mkdtempSync(path.join(tmpdir(), "ft-site-"));
  buildSite({ config, outDir: out, bulletins: [b] });
  for (const f of ["index.html", "archive.html", "about.html", "library.html", "upload.html", "feed.xml", "sw.js", `bulletin/${today}.html`, "bulletin/latest.txt", "bulletin/latest.json"]) {
    assert.ok(existsSync(path.join(out, f)), f);
  }
  const html = readFileSync(path.join(out, "index.html"), "utf8");
  assert.match(html, /unavailable today/);
  assert.match(html, /t\.me\/share/);
  assert.ok(Buffer.byteLength(html) < 200 * 1024);
});
