// Claude writer: sends ONLY the day's facts JSON and asks for short and long
// bulletins in plain Burmese and English, as structured JSON output.

import Anthropic from "@anthropic-ai/sdk";
import { LABELS, ACTIONS } from "./phrases.js";

const SCHEMA = {
  type: "object",
  properties: {
    en_short: { type: "string" },
    en_long: { type: "string" },
    my_short: { type: "string" },
    my_long: { type: "string" },
  },
  required: ["en_short", "en_long", "my_short", "my_long"],
  additionalProperties: false,
};

export function systemPrompt({ shortMax, longMax }) {
  return `You write a daily climate and disaster bulletin for communities, local newsrooms and civil society groups in northern and eastern Myanmar (Kachin, northern Shan, Kayah/Karenni, Kayin and nearby). Many readers are on old phones and forward the text through Facebook, Telegram, Viber and Signal, so the text must be clear, calm and practical.

You receive one JSON object of facts for the day. Write four texts:
- en_short and my_short: at most ${shortMax} characters each.
- en_long and my_long: at most ${longMax} characters each, region by region, with practical advice.

Rules:
- Use only facts in the JSON. Do not guess, and do not write any number that is not in the JSON (no new totals, ranges or rounding). Leaving a number out is fine.
- Lead with the most serious hazard (the first item in "hazards") and the places affected.
- Give one practical action per hazard type. Prefer the wording in "actions" below; keep actions free of numbers.
- Hazards with "confidence": "medium" are uncertain: say "possible" (Burmese: ဖြစ်နိုင်ခြေ).
- If "hazards" is empty, write a short calm summary ("No warnings today...") using "overview".
- In the long texts, after the Myanmar hazards, add one line on the Mekong ("mekong": flow compared with normal for this month, and the trend), then a "Nearby" part for "regional" items (cyclones at sea, severe weather just across the border). Keep Myanmar first. Never present a neighbouring country's forecast as a forecast for a Myanmar town.
- Mention a regional item in the short texts only if it is a cyclone with "near_myanmar": true.
- Burmese: plain, everyday Burmese in Myanmar Unicode (never Zawgyi). Use the Burmese place names from the JSON (name_my). Burmese or Latin digits are both fine.
- English: plain words, short sentences.
- Do not add a disclaimer or a sources list; those are added separately.
- Do not name or imitate any government agency.

Standard hazard labels (English / Burmese):
${Object.entries(LABELS).map(([k, v]) => `${k}: ${v.en} / ${v.my}`).join("\n")}

Actions (English / Burmese):
${Object.entries(ACTIONS).map(([k, v]) => `${k}: ${v.en} / ${v.my}`).join("\n")}`;
}

// Only the parts of the facts the writer needs (no URLs or raw source data).
export function factsForModel(facts) {
  return {
    date: facts.date,
    region_en: facts.region_en,
    region_my: facts.region_my,
    hazards: facts.hazards.map(({ type, level, confidence, day, location, values }) => ({ type, level, confidence, day, location, values })),
    overview: facts.overview,
    mekong: facts.mekong ?? [],
    regional: (facts.regional ?? []).map(({ type, level, confidence, day, location, values, near_myanmar }) => ({ type, level, confidence, day, location, values, near_myanmar })),
    sources_unavailable: facts.sources_unavailable.map((s) => s.source_name),
  };
}

export async function writeWithClaude(facts, { model, shortMax, longMax, feedback = null, client = new Anthropic() }) {
  const messages = [
    { role: "user", content: `Facts for ${facts.date}:\n${JSON.stringify(factsForModel(facts), null, 1)}` },
  ];
  if (feedback) {
    messages.push({ role: "assistant", content: feedback.previous });
    messages.push({ role: "user", content: `Please fix these problems and return all four texts again:\n${feedback.problems.join("\n")}` });
  }
  const response = await client.beta.messages.create({
    model,
    max_tokens: 16000,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    output_config: { effort: "medium", format: { type: "json_schema", schema: SCHEMA } },
    system: systemPrompt({ shortMax, longMax }),
    messages,
  });
  if (response.stop_reason === "refusal") throw new Error("Claude declined the request");
  if (response.stop_reason === "max_tokens") throw new Error("Claude output was cut off");
  const text = response.content.filter((b) => b.type === "text").map((b) => b.text).join("");
  const out = JSON.parse(text);
  return {
    raw: text,
    texts: {
      en: { short: out.en_short.trim(), long: out.en_long.trim() },
      my: { short: out.my_short.trim(), long: out.my_long.trim() },
    },
  };
}
