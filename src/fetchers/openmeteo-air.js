// Open-Meteo Air Quality API (Copernicus Atmosphere Monitoring Service, CAMS):
// hourly PM2.5 and US AQI, summarised to daily mean and max. Free, no key.

export const id = "openmeteo_air";

export function buildUrl({ project, locations }) {
  const towns = locations.towns;
  const p = new URLSearchParams({
    latitude: towns.map((t) => t.lat).join(","),
    longitude: towns.map((t) => t.lon).join(","),
    hourly: "pm2_5,us_aqi",
    timezone: project.timezone,
    forecast_days: "2",
  });
  return `https://air-quality-api.open-meteo.com/v1/air-quality?${p}`;
}

const round1 = (x) => Math.round(x * 10) / 10;

export function dailySummary(hourly) {
  const byDate = new Map();
  hourly.time.forEach((t, i) => {
    const date = t.slice(0, 10);
    if (!byDate.has(date)) byDate.set(date, { pm: [], aqi: [] });
    const d = byDate.get(date);
    if (hourly.pm2_5[i] != null) d.pm.push(hourly.pm2_5[i]);
    if (hourly.us_aqi[i] != null) d.aqi.push(hourly.us_aqi[i]);
  });
  return [...byDate.entries()].map(([date, d]) => ({
    date,
    pm25_mean: d.pm.length ? round1(d.pm.reduce((a, b) => a + b, 0) / d.pm.length) : null,
    pm25_max: d.pm.length ? round1(Math.max(...d.pm)) : null,
    aqi_max: d.aqi.length ? Math.max(...d.aqi) : null,
    hours: d.pm.length,
  }));
}

export function parse(raw, { locations }, { url, fetchedAt }) {
  const body = typeof raw === "string" ? JSON.parse(raw) : raw;
  const list = Array.isArray(body) ? body : [body];
  const towns = locations.towns;
  if (list.length !== towns.length) {
    throw new Error(`Expected ${towns.length} locations, got ${list.length}`);
  }
  const values = {};
  list.forEach((loc, i) => {
    values[towns[i].id] = { daily: dailySummary(loc.hourly) };
  });
  const days = values[towns[0].id].daily;
  return {
    source_name: "Copernicus Atmosphere Monitoring Service (CAMS) via Open-Meteo",
    dataset: "CAMS global air quality forecast (PM2.5, US AQI)",
    url,
    fetched_at: fetchedAt,
    data_valid_time: `${days[0]?.date} to ${days[days.length - 1]?.date}`,
    values,
    status: "ok",
  };
}
