// Deterministic bulletin writer. Used when no Claude API key is set, and as
// the safe fallback when the Claude output fails validation. Uses only facts.

import { LABELS, ACTIONS, WORDS } from "./phrases.js";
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
    default:
      return "";
  }
}

function label(h, lang) {
  const base = LABELS[h.level]?.[lang] ?? h.level;
  if (h.confidence !== "medium") return base;
  return lang === "my" ? `${base} ${WORDS.possible.my}` : `${WORDS.possible.en} ${base.toLowerCase()}`;
}

const placeName = (h, lang) => (h.location ? h.location[`name_${lang}`] : "");

// Group hazards of the same level so each line lists several places.
function groups(facts) {
  const map = new Map();
  for (const h of facts.hazards) {
    const key = `${h.level}:${h.confidence}`;
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(h);
  }
  return [...map.values()];
}

export function shortText(facts, lang) {
  if (!facts.hazards.length) return WORDS.calm[lang];
  const [first] = groups(facts);
  const places = first.map((h) => placeName(h, lang)).filter(Boolean);
  const head = `${label(first[0], lang)}: ${places.slice(0, 3).join(SEP[lang].list)}`;
  const rest = facts.hazards.length - first.length;
  const tail = rest > 0 ? (lang === "my" ? ` (${WORDS.more.my} ${myNum(rest)})` : ` (+${rest} ${WORDS.more.en})`) : "";
  return `${head} ${dayWord(first[0], facts.date, lang)}${SEP[lang].end}${tail} ${ACTIONS[first[0].type][lang]}`;
}

export function longText(facts, lang) {
  const lines = [];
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
    return lines.join("\n");
  }
  const { end, list, item } = SEP[lang];
  const seenActions = new Set();
  for (const g of groups(facts)) {
    const items = g.map((h) => {
      const p = placeName(h, lang);
      return p ? `${p} (${valueText(h, lang)}${list}${dayWord(h, facts.date, lang)})` : `${valueText(h, lang)}`;
    });
    let line = `${label(g[0], lang)}: ${items.join(item)}${end}`;
    if (!seenActions.has(g[0].type)) {
      line += ` ${ACTIONS[g[0].type][lang]}`;
      seenActions.add(g[0].type);
    }
    lines.push(line);
  }
  return lines.join("\n");
}

export function writeTemplate(facts) {
  return {
    en: { short: shortText(facts, "en"), long: longText(facts, "en") },
    my: { short: shortText(facts, "my"), long: longText(facts, "my") },
  };
}
