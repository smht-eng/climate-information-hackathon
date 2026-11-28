// Thai Meteorological Department open data: 7-day forecast for the Thai border
// provinces next to the target areas, plus the English storm / weather warning
// RSS. Used only as a cross-check, never as a forecast for Myanmar towns.

export const id = "tmd";

export function buildUrl({ project }) {
  const uid = process.env.TMD_UID || project.tmd.uid_default;
  const ukey = process.env.TMD_UKEY || project.tmd.ukey_default;
  return `https://data.tmd.go.th/api/WeatherForecast7Days/V2/?uid=${encodeURIComponent(uid)}&ukey=${encodeURIComponent(ukey)}`;
}

export const WARNINGS_URL = "https://www.tmd.go.th/en/api/xml/storm-tracking";

const tag = (xml, name) => {
  const re = new RegExp(`<${name}[^>]*>([\\s\\S]*?)</${name}>`, "g");
  return [...xml.matchAll(re)].map((m) => m[1]);
};
const decode = (s) =>
  s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/\s+/g, " ")
    .trim();

export function parseForecast(xml, borderProvinces) {
  const provinces = [];
  for (const block of tag(xml, "Province")) {
    const name = decode(tag(block, "ProvinceNameEnglish")[0] ?? "");
    const wanted = borderProvinces.find((b) => b.name.toLowerCase() === name.toLowerCase());
    if (!wanted) continue;
    const f = tag(block, "SevenDaysForecast")[0] ?? "";
    const dates = tag(f, "ForecastDate");
    const tmax = tag(f, "MaximumTemperature").map(Number);
    const tmin = tag(f, "MinimumTemperature").map(Number);
    const rain = tag(f, "PercentRainCover").map(Number);
    const desc = tag(f, "DescriptionEnglish").map(decode);
    const days = dates
      .map((d, i) => {
        const [dd, mm, yyyy] = d.split("/");
        return { date: `${yyyy}-${mm}-${dd}`, tmax: tmax[i], tmin: tmin[i], rain_cover_pct: rain[i], description: desc[i] };
      })
      .sort((a, b) => a.date.localeCompare(b.date));
    provinces.push({ name, next_to: wanted.next_to, days });
  }
  return provinces;
}

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const DATE_RE = /(\d{1,2})(?:\s*[-–]\s*(\d{1,2}))?\s+(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{4})/gi;
// Wording TMD uses for the parts of Thailand that border our target areas.
const BORDER_WORDS = /\b(north|northern|upper thailand|mae hong son|tak|chiang rai|west)\b/i;

// Latest date mentioned in a warning ("During 28-30 November 2026" -> 2026-11-30).
export function warningEndDate(text) {
  let latest = null;
  for (const m of text.matchAll(DATE_RE)) {
    const day = m[2] ?? m[1];
    const iso = `${m[4]}-${String(MONTHS.indexOf(m[3].toLowerCase()) + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    if (!latest || iso > latest) latest = iso;
  }
  return latest;
}

export function parseWarnings(xml, today, limit = 10) {
  return tag(xml, "item")
    .slice(0, limit)
    .map((item) => {
      const title = decode(tag(item, "title")[0] ?? "");
      const description = decode(tag(item, "description")[0] ?? "");
      return { title, description, valid_until: warningEndDate(`${title} ${description}`) };
    })
    .filter((w) => w.valid_until && w.valid_until >= today && BORDER_WORDS.test(`${w.title} ${w.description}`));
}

export function parse({ forecastXml, warningsXml }, { project }, { url, fetchedAt, today }) {
  const provinces = parseForecast(forecastXml, project.tmd.border_provinces);
  if (provinces.length === 0) throw new Error("No border provinces found in TMD forecast");
  const warnings = warningsXml ? parseWarnings(warningsXml, today) : [];
  const days = provinces[0].days;
  return {
    source_name: "Thai Meteorological Department (TMD)",
    dataset: "7-day provincial forecast and weather warnings (cross-check for the Thai border)",
    url,
    fetched_at: fetchedAt,
    data_valid_time: `${days[0]?.date} to ${days[days.length - 1]?.date}`,
    values: { provinces, warnings, warnings_url: WARNINGS_URL, warnings_status: warningsXml ? "ok" : "unavailable" },
    status: "ok",
  };
}
