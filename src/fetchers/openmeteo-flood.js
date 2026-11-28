// Open-Meteo Global Flood API (GloFAS v4, Copernicus EMS): 7-day river
// discharge forecast at each river point. Free, no key.

import { readJsonIfExists } from "../lib/config.js";

export const id = "openmeteo_flood";

// Use the snapped river coordinates from the monthly baseline job if present.
export function riverPoints(locations, thresholds = readJsonIfExists("data/flood-thresholds.json", {})) {
  return locations.rivers.map((r) => {
    const t = thresholds?.points?.[r.id];
    return { ...r, lat: t?.lat ?? r.lat, lon: t?.lon ?? r.lon };
  });
}

export function buildUrl({ project, locations }) {
  const pts = riverPoints(locations);
  const p = new URLSearchParams({
    latitude: pts.map((r) => r.lat).join(","),
    longitude: pts.map((r) => r.lon).join(","),
    daily: "river_discharge,river_discharge_max,river_discharge_p75",
    forecast_days: String(project.flood.forecast_days),
  });
  return `https://flood-api.open-meteo.com/v1/flood?${p}`;
}

export function parse(raw, { locations }, { url, fetchedAt }) {
  const body = typeof raw === "string" ? JSON.parse(raw) : raw;
  const list = Array.isArray(body) ? body : [body];
  const rivers = locations.rivers;
  if (list.length !== rivers.length) {
    throw new Error(`Expected ${rivers.length} river points, got ${list.length}`);
  }
  const values = {};
  list.forEach((loc, i) => {
    values[rivers[i].id] = {
      lat: loc.latitude,
      lon: loc.longitude,
      dates: loc.daily.time,
      river_discharge: loc.daily.river_discharge,
      river_discharge_max: loc.daily.river_discharge_max,
      river_discharge_p75: loc.daily.river_discharge_p75,
    };
  });
  const dates = list[0].daily.time;
  return {
    source_name: "Open-Meteo Global Flood API",
    dataset: "GloFAS v4 river discharge forecast (Copernicus Emergency Management Service)",
    url,
    fetched_at: fetchedAt,
    data_valid_time: `${dates[0]} to ${dates[dates.length - 1]}`,
    values,
    status: "ok",
  };
}
