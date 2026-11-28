// USGS real-time earthquake feed (M2.5+, past day). Free, no key.
// Returns every event inside the region box; the rules engine applies the
// magnitude and distance thresholds.

import { inBbox } from "../lib/time.js";

export const id = "usgs";

export function buildUrl() {
  return "https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/2.5_day.geojson";
}

export function parse(raw, { project }, { url, fetchedAt }) {
  const body = typeof raw === "string" ? JSON.parse(raw) : raw;
  const events = (body.features || [])
    .map((f) => ({
      id: f.id,
      mag: f.properties.mag,
      place: f.properties.place,
      time: new Date(f.properties.time).toISOString(),
      lon: f.geometry.coordinates[0],
      lat: f.geometry.coordinates[1],
      depth_km: f.geometry.coordinates[2],
      url: f.properties.url,
    }))
    .filter((e) => inBbox(e.lat, e.lon, project.bbox));
  return {
    source_name: "USGS Earthquake Hazards Program",
    dataset: "Real-time earthquake feed, M2.5+ past day",
    url,
    fetched_at: fetchedAt,
    data_valid_time: new Date(body.metadata?.generated ?? Date.now()).toISOString(),
    values: { events },
    status: "ok",
  };
}
