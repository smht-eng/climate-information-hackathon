// Same two-model Open-Meteo forecast as the Myanmar towns, but for places just
// across the border (Yunnan, Laos, Thailand, NE India, Bangladesh).

import * as forecast from "./openmeteo-forecast.js";

export const id = "regional_forecast";

const asTowns = (config) => ({ ...config, locations: { ...config.locations, towns: config.locations.neighbours ?? [] } });

export function buildUrl(config) {
  return forecast.buildUrl(asTowns(config));
}

export function parse(raw, config, meta) {
  const r = forecast.parse(raw, asTowns(config), meta);
  return { ...r, dataset: `${r.dataset}, neighbouring areas` };
}
