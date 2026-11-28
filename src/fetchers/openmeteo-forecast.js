// Open-Meteo Forecast API: daily heat and rain from two independent models
// (ECMWF IFS as the main value, NOAA GFS as the check). Free, no key.

export const id = "openmeteo_forecast";

const DAILY = [
  "temperature_2m_max",
  "temperature_2m_min",
  "apparent_temperature_max",
  "precipitation_sum",
  "precipitation_probability_max",
  "wind_gusts_10m_max",
];

export function buildUrl({ project, locations }) {
  const towns = locations.towns;
  const p = new URLSearchParams({
    latitude: towns.map((t) => t.lat).join(","),
    longitude: towns.map((t) => t.lon).join(","),
    daily: DAILY.join(","),
    models: project.forecast.models.join(","),
    timezone: project.timezone,
    forecast_days: String(project.forecast.forecast_days),
  });
  return `https://api.open-meteo.com/v1/forecast?${p}`;
}

export function parse(raw, { project, locations }, { url, fetchedAt }) {
  const body = typeof raw === "string" ? JSON.parse(raw) : raw;
  const list = Array.isArray(body) ? body : [body];
  const towns = locations.towns;
  if (list.length !== towns.length) {
    throw new Error(`Expected ${towns.length} locations, got ${list.length}`);
  }
  const models = project.forecast.models;
  const values = {};
  list.forEach((loc, i) => {
    const daily = loc.daily;
    const perModel = {};
    for (const m of models) {
      perModel[m] = {};
      for (const v of DAILY) {
        perModel[m][v] = daily[`${v}_${m}`] ?? null;
      }
    }
    values[towns[i].id] = { dates: daily.time, models: perModel };
  });
  const dates = list[0].daily.time;
  const labels = models.map((m) => project.forecast.model_labels?.[m] ?? m).join(" and ");
  return {
    source_name: "Open-Meteo",
    dataset: `Weather forecast, ${labels} models`,
    url,
    fetched_at: fetchedAt,
    data_valid_time: `${dates[0]} to ${dates[dates.length - 1]}`,
    values,
    status: "ok",
  };
}
