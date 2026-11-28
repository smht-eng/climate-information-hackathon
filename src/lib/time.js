// Myanmar Time is UTC+06:30 with no daylight saving.
const MMT_OFFSET_MIN = 6 * 60 + 30;

export function mmtNow(now = new Date()) {
  return new Date(now.getTime() + MMT_OFFSET_MIN * 60000);
}

// Bulletin date (YYYY-MM-DD) in Myanmar Time.
export function bulletinDate(now = new Date()) {
  return mmtNow(now).toISOString().slice(0, 10);
}

export function addDays(isoDate, days) {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function haversineKm(lat1, lon1, lat2, lon2) {
  const R = 6371;
  const toRad = (x) => (x * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

export function inBbox(lat, lon, bbox) {
  return lat >= bbox.south && lat <= bbox.north && lon >= bbox.west && lon <= bbox.east;
}
