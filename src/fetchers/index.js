// Runs every enabled fetcher in parallel. A failed source never stops the
// bulletin: it is recorded with status "unavailable" and no values.

import { httpGet } from "../lib/http.js";
import * as forecast from "./openmeteo-forecast.js";
import * as flood from "./openmeteo-flood.js";
import * as air from "./openmeteo-air.js";
import * as usgs from "./usgs.js";
import * as gdacs from "./gdacs.js";
import * as tmd from "./tmd.js";
import * as regional from "./openmeteo-regional.js";

// Tier 1. Tier 2/3 fetchers get added here behind their config flags.
export const FETCHERS = [forecast, flood, air, usgs, gdacs, tmd, regional];

const SOURCE_NAMES = {
  openmeteo_forecast: "Open-Meteo",
  openmeteo_flood: "Open-Meteo Global Flood API",
  openmeteo_air: "Copernicus Atmosphere Monitoring Service (CAMS) via Open-Meteo",
  usgs: "USGS Earthquake Hazards Program",
  gdacs: "GDACS (UN / EU Joint Research Centre)",
  tmd: "Thai Meteorological Department (TMD)",
  regional_forecast: "Open-Meteo (neighbouring areas)",
};

async function runOne(f, config, { get, today }) {
  const url = f.buildUrl(config);
  const fetchedAt = new Date().toISOString();
  try {
    if (f.id === "tmd") {
      const forecastXml = await get(url);
      let warningsXml = null;
      try {
        warningsXml = await get(tmd.WARNINGS_URL);
      } catch {
        // Warnings are optional; the forecast alone is still useful.
      }
      return f.parse({ forecastXml, warningsXml }, config, { url, fetchedAt, today });
    }
    const raw = await get(url);
    return f.parse(raw, config, { url, fetchedAt, today });
  } catch (err) {
    return {
      source_name: SOURCE_NAMES[f.id] ?? f.id,
      dataset: null,
      url,
      fetched_at: fetchedAt,
      data_valid_time: null,
      values: null,
      status: "unavailable",
      error: String(err.message || err).slice(0, 300),
    };
  }
}

// `get` is injectable so tests can serve saved responses or simulate failures.
export async function runFetchers(config, { today, get = httpGet } = {}) {
  const enabled = FETCHERS.filter((f) => config.project.sources[f.id]);
  const results = await Promise.all(enabled.map((f) => runOne(f, config, { get, today })));
  return Object.fromEntries(enabled.map((f, i) => [f.id, results[i]]));
}
