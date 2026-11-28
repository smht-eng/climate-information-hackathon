// Checks every bulletin text before it is published.

import { graphemeLength, extractNumbers, looksLikeZawgyi } from "../lib/text.js";

// Numbers allowed in text even though they are not in the facts: units and
// time words ("24 hours", "PM2.5", "m³/s").
const ALWAYS_ALLOWED = new Set([2.5, 3, 24, 48, 72]);

export function allowedNumbers(facts) {
  const set = new Set(ALWAYS_ALLOWED);
  const walk = (x) => {
    if (x == null) return;
    if (typeof x === "number") { set.add(x); set.add(Math.abs(x)); return; }
    if (typeof x === "string") {
      // Dates and names with digits (e.g. "2026-11-28" -> 2026, 11, 28).
      for (const n of extractNumbers(x)) set.add(n);
      return;
    }
    if (Array.isArray(x)) return x.forEach(walk);
    if (typeof x === "object") return Object.values(x).forEach(walk);
  };
  walk({ date: facts.date, hazards: facts.hazards, overview: facts.overview, regional: facts.regional, mekong: facts.mekong });
  return set;
}

export function unknownNumbers(text, facts) {
  const allowed = allowedNumbers(facts);
  return extractNumbers(text).filter((n) => !allowed.has(n));
}

// Returns a list of problems; empty means the text is fine.
export function checkText(text, { max, facts, lang }) {
  const problems = [];
  if (!text || !text.trim()) problems.push("empty");
  const len = graphemeLength(text ?? "");
  if (len > max) problems.push(`too long: ${len} > ${max}`);
  const bad = unknownNumbers(text ?? "", facts);
  if (bad.length) problems.push(`numbers not in facts: ${bad.join(", ")}`);
  if (lang === "my") {
    if (looksLikeZawgyi(text ?? "")) problems.push("looks like Zawgyi, not Unicode");
    if (!/[က-႟]/.test(text ?? "")) problems.push("no Burmese script");
  }
  return problems;
}

export function checkBulletin(texts, facts, { shortMax, longMax }) {
  const out = {};
  for (const lang of ["en", "my"]) {
    out[lang] = {
      short: checkText(texts[lang]?.short, { max: shortMax, facts, lang }),
      long: checkText(texts[lang]?.long, { max: longMax, facts, lang }),
    };
  }
  return out;
}
