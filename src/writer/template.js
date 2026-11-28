// Deterministic bulletin writer. Used when no Claude API key is set, and as
// the safe fallback when the Claude output fails validation. Uses only facts.

import { LABELS, ACTIONS, WORDS, RIVER_STATUS, TREND } from "./phrases.js";
import { addDays } from "../lib/time.js";

const MY_DIGITS = "၀၁၂၃၄၅၆၇၈၉";
const myNum = (n) => String(n).replace(/\d/g, (d) => MY_DIGITS[d]);
const num = (lang, n) => (lang === "my" ? myNum(n) : String(n));

const MONTHS = {
  en: ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"],
  my: ["ဇန်နဝါရီ", "ဖေဖော်ဝါရီ", "မတ်", "ဧပြီ", "မေ", "ဇွန်", "ဇူလိုင်", "ဩဂုတ်", "စက်တင်ဘာ", "အောက်တိုဘာ", "နိုဝင်ဘာ", "ဒီဇင်ဘာ"],
};

function dayWord(h, today, lang) {
  if (h.day === today) return WORDS.today[lang];
  if (h.day === addDays(today, 1)) return WORDS.tomorrow[lang];
  const [, m, d] = String(h.day).split("-").map(Number);
  if (!m || !d) return h.day;
  return lang === "my" ? `${MONTHS.my[m - 1]} ${myNum(d)}` : `${d} ${MONTHS.en[m - 1]}`;
}

const SEP = { en: { list: ", ", end: ".", item: "; " }, my: { list: "၊ ", end: "။", item: "၊ " } };

function valueText(h, lang) {
  const v = h.values;
  const n = (x) => num(lang, x);
  switch (h.type) {
    case "heat":
      if (h.level === "heatwave") {
        return lang === "my"
          ? `အမြင့်ဆုံး ${n(v.max_temp_c)}°C၊ ပုံမှန်ထက် ${n(v.above_normal_c)}°C ပိုပူ`
          : `max ${v.max_temp_c}°C, ${v.above_normal_c}°C above normal`;
      }
      return lang === "my" ? `ခံစားရသော အပူ ${n(v.apparent_max_c)}°C` : `feels like ${v.apparent_max_c}°C`;
    case "rain":
      return lang === "my" ? `မိုးရေ ${n(v.rain_mm)} မီလီမီတာ` : `${v.rain_mm} mm`;
    case "flood":
      return lang === "my" ? `ရေစီးနှုန်း ${n(v.discharge_m3s)} m³/s` : `river flow ${v.discharge_m3s} m³/s`;
    case "smoke":
      return lang === "my" ? `PM2.5 ပျမ်းမျှ ${n(v.pm25_mean)}` : `PM2.5 average ${v.pm25_mean}`;
    case "earthquake":
      return lang === "my"
        ? `ပြင်းအား ${n(v.magnitude)}၊ ${n(v.distance_km)} ကီလိုမီတာ အကွာ`
        : `magnitude ${v.magnitude}, ${v.distance_km} km away`;
    case "gdacs":
      return v.name;
    case "wind":
      return lang === "my" ? `လေပြင်း ${n(v.gust_kmh)} km/h` : `gusts ${v.gust_kmh} km/h`;
    case "cyclone":
      return lang === "my"
        ? `${v.name}၊ ${v.nearest_town_my} မှ ${n(v.distance_km)} ${WORDS.km_from.my}`
        : `${v.name}, ${v.distance_km} ${WORDS.km_from.en} ${v.nearest_town_en}`;
    case "tmd_warning":
      return v.title;
    default:
      return "";
  }
}

function label(h, lang) {
  const base = LABELS[h.level]?.[lang] ?? h.level;
  if (h.confidence !== "medium") return base;
  return lang === "my" ? `${base} ${WORDS.possible.my}` : `${WORDS.possible.en} ${base.toLowerCase()}`;
}

const placeName = (h, lang) => {
  if (!h.location) return "";
  const name = h.location[`name_${lang}`];
  const country = h.location[`country_${lang}`];
  return country ? `${name} (${country})` : name;
};

// Group hazards of the same level so each line lists several places.
function groups(facts, list = facts.hazards) {
  const map = new Map();
  for (const h of list) {
    const key = `${h.level}:${h.confidence}`;
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(h);
  }
  return [...map.values()];
}

// A cyclone heading near Myanmar is worth the short text even on a calm day.
const nearCyclone = (facts) => (facts.regional ?? []).find((h) => h.type === "cyclone" && h.near_myanmar);

export function shortText(facts, lang) {
  if (!facts.hazards.length) {
    const c = nearCyclone(facts);
    if (!c) return WORDS.calm[lang];
    return `${WORDS.calm[lang]} ${label(c, lang)}: ${valueText(c, lang)}${SEP[lang].end}`;
  }
  const [first] = groups(facts);
  const places = first.map((h) => placeName(h, lang)).filter(Boolean);
  const head = `${label(first[0], lang)}: ${places.slice(0, 3).join(SEP[lang].list)}`;
  const rest = facts.hazards.length - first.length;
  const tail = rest > 0 ? (lang === "my" ? ` (${WORDS.more.my} ${myNum(rest)})` : ` (+${rest} ${WORDS.more.en})`) : "";
  return `${head} ${dayWord(first[0], facts.date, lang)}${SEP[lang].end}${tail} ${ACTIONS[first[0].type][lang]}`;
}

function hazardLines(facts, list, lang, { prefix = "", maxGroups = Infinity, seenActions = new Set() } = {}) {
  const { end, list: sep, item } = SEP[lang];
  return groups(facts, list).slice(0, maxGroups).map((g) => {
    const items = g.map((h) => {
      const p = placeName(h, lang);
      return p ? `${p} (${valueText(h, lang)}${sep}${dayWord(h, facts.date, lang)})` : `${valueText(h, lang)}`;
    });
    let line = `${prefix}${label(g[0], lang)}: ${items.join(item)}${end}`;
    if (ACTIONS[g[0].type] && !seenActions.has(g[0].type)) {
      line += ` ${ACTIONS[g[0].type][lang]}`;
      seenActions.add(g[0].type);
    }
    return line;
  });
}

// "Mekong: Golden Triangle 1200 m³/s, 62% of normal for this month, falling; ..."
export function mekongLine(facts, lang) {
  const m = facts.mekong ?? [];
  if (!m.length) return null;
  const { end, list, item } = SEP[lang];
  const parts = m.map((r) => {
    const v = r.values;
    const name = r.location[`short_${lang}`] ?? r.location[`name_${lang}`];
    return lang === "my"
      ? `${name} ${myNum(v.discharge_m3s)} m³/s${list}${WORDS.of_normal.my} ${myNum(v.percent_of_normal)}%${list}${RIVER_STATUS[r.status].my}${list}${TREND[r.trend].my}`
      : `${name} ${v.discharge_m3s} m³/s${list}${v.percent_of_normal}% ${WORDS.of_normal.en} (${RIVER_STATUS[r.status].en})${list}${TREND[r.trend].en}`;
  });
  return `${WORDS.mekong[lang]}: ${parts.join(item)}${end}`;
}

export function longText(facts, lang) {
  const lines = [];
  const seenActions = new Set();
  if (!facts.hazards.length) {
    lines.push(WORDS.calm[lang]);
    const o = facts.overview;
    if (o?.hottest) {
      lines.push(lang === "my"
        ? `အပူဆုံး: ${o.hottest.location.name_my} ${myNum(o.hottest.max_temp_c)}°C။`
        : `Hottest: ${o.hottest.location.name_en} ${o.hottest.max_temp_c}°C.`);
    }
    if (o?.wettest && o.wettest.rain_mm > 0) {
      lines.push(lang === "my"
        ? `မိုးအများဆုံး: ${o.wettest.location.name_my} ${myNum(o.wettest.rain_mm)} မီလီမီတာ။`
        : `Most rain: ${o.wettest.location.name_en} ${o.wettest.rain_mm} mm.`);
    }
  } else {
    lines.push(...hazardLines(facts, facts.hazards, lang, { seenActions }));
  }
  // Order matters: if the text is too long, truncation cuts from the end,
  // so Myanmar comes first, then the Mekong, then the wider region.
  const mk = mekongLine(facts, lang);
  if (mk) lines.push(mk);
  const nearby = facts.regional ?? [];
  if (nearby.length) {
    lines.push(...hazardLines(facts, nearby, lang, { prefix: `${WORDS.nearby[lang]} — `, maxGroups: 4, seenActions }));
  }
  return lines.join("\n");
}

export function writeTemplate(facts) {
  return {
    en: { short: shortText(facts, "en"), long: longText(facts, "en") },
    my: { short: shortText(facts, "my"), long: longText(facts, "my") },
  };
}
