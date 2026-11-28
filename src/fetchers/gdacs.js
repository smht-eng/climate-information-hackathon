// GDACS (UN / EU JRC Global Disaster Alert and Coordination System): current
// events in or near Myanmar. Free, no key.

import { inBbox } from "../lib/time.js";

export const id = "gdacs";

export function buildUrl() {
  return "https://www.gdacs.org/gdacsapi/api/events/geteventlist/SEARCH?eventlist=EQ;TC;FL;DR;WF&alertlevel=green;orange;red";
}

const TYPE_NAMES = { EQ: "earthquake", TC: "tropical cyclone", FL: "flood", DR: "drought", WF: "wildfire", VO: "volcano" };

export function parse(raw, { project }, { url, fetchedAt }) {
  const body = typeof raw === "string" ? JSON.parse(raw) : raw;
  const events = (body.features || [])
    .filter((f) => {
      const p = f.properties;
      const [lon, lat] = f.geometry?.coordinates ?? [];
      const touchesMyanmar = (p.affectedcountries || []).some((c) => c.iso3 === "MMR");
      return touchesMyanmar || (lat != null && inBbox(lat, lon, project.bbox));
    })
    .map((f) => {
      const p = f.properties;
      return {
        id: `${p.eventtype}-${p.eventid}`,
        type: p.eventtype,
        type_name: TYPE_NAMES[p.eventtype] ?? p.eventtype,
        name: p.name,
        alertlevel: p.alertlevel,
        country: p.country,
        from: p.fromdate,
        to: p.todate,
        lon: f.geometry.coordinates[0],
        lat: f.geometry.coordinates[1],
        in_region: inBbox(f.geometry.coordinates[1], f.geometry.coordinates[0], project.bbox),
        severity: p.severitydata?.severitytext ?? null,
        url: p.url?.report ?? null,
      };
    });
  return {
    source_name: "GDACS (UN / EU Joint Research Centre)",
    dataset: "Global Disaster Alert and Coordination System current events",
    url,
    fetched_at: fetchedAt,
    data_valid_time: fetchedAt,
    values: { events },
    status: "ok",
  };
}
