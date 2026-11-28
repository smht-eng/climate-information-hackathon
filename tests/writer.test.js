import { test } from "node:test";
import assert from "node:assert/strict";
import { loadConfig } from "../src/lib/config.js";
import { writeTemplate } from "../src/writer/template.js";
import { writeBulletin } from "../src/writer/index.js";
import { checkBulletin, unknownNumbers } from "../src/writer/validate.js";
import { graphemeLength } from "../src/lib/text.js";

const { project, locations } = loadConfig();
const limits = { shortMax: project.writer.short_max, longMax: project.writer.long_max };
const place = (t) => ({ id: t.id, name_en: t.name_en, name_my: t.name_my, state_en: t.state_en, state_my: t.state_my });

// A busy day: a hazard at every town, to stress the length limits.
function busyFacts() {
  const hazards = locations.towns.flatMap((t, i) => [
    { type: "rain", level: "rain_very_heavy", confidence: i % 2 ? "medium" : "high", day: "2026-07-10", location: place(t), values: { rain_mm: 100 + i, rain_chance_pct: 90 }, rank: 4 },
    { type: "heat", level: "heat_caution", confidence: "high", day: "2026-07-11", location: place(t), values: { apparent_max_c: 40 + (i % 3), max_temp_c: 35 }, rank: 2 },
  ]);
  return { date: "2026-07-10", hazards, overview: null, sources_unavailable: [] };
}
const calmFacts = { date: "2026-11-28", hazards: [], overview: { hottest: { location: place(locations.towns[0]), max_temp_c: 32 }, wettest: null }, sources_unavailable: [] };
const silent = () => {};

test("template: calm day passes all checks in both languages", () => {
  const t = writeTemplate(calmFacts);
  const report = checkBulletin(t, calmFacts, limits);
  for (const lang of ["en", "my"]) for (const k of ["short", "long"]) assert.deepEqual(report[lang][k], [], `${lang} ${k}`);
});

test("writeBulletin keeps a busy day within 200 / 1000 graphemes", async () => {
  const facts = busyFacts();
  const r = await writeBulletin(facts, { project, hasKey: false, log: silent });
  for (const lang of ["en", "my"]) {
    assert.ok(graphemeLength(r.texts[lang].short) <= 200, `${lang} short ${graphemeLength(r.texts[lang].short)}`);
    assert.ok(graphemeLength(r.texts[lang].long) <= 1000, `${lang} long ${graphemeLength(r.texts[lang].long)}`);
    assert.deepEqual(unknownNumbers(r.texts[lang].long, facts), []);
  }
  assert.match(r.texts.my.short, /[က-႟]/);
});

test("invented numbers are caught", () => {
  assert.deepEqual(unknownNumbers("Heavy rain, 120 mm in Putao", { date: "2026-07-10", hazards: [{ values: { rain_mm: 100 } }] }), [120]);
});

test("Claude path: retries on invented numbers, then accepts a clean answer", async () => {
  const facts = busyFacts();
  const calls = [];
  const good = { en: { short: "Very heavy rain in Myitkyina today.", long: "Very heavy rain in Myitkyina: 100 mm today." }, my: { short: "မြစ်ကြီးနား မိုးအလွန်သည်းထန်။", long: "မြစ်ကြီးနား မိုးရေ ၁၀၀ မီလီမီတာ။" } };
  const bad = { ...good, en: { ...good.en, long: "Very heavy rain in Myitkyina: 999 mm today." } };
  const writeFn = async (_f, o) => { calls.push(o.feedback); return { raw: "{}", texts: calls.length === 1 ? bad : good }; };
  const r = await writeBulletin(facts, { project, hasKey: true, writeFn, log: silent });
  assert.equal(calls.length, 2);
  assert.match(calls[1].problems.join(), /999/);
  assert.equal(r.writer, "claude");
  assert.deepEqual(r.template_fallbacks, []);
  assert.equal(r.texts.en.long, good.en.long);
});

test("Claude path: persistent problems fall back to the template for that field only", async () => {
  const facts = busyFacts();
  const bad = { en: { short: "Rain.", long: "Rain of 12345 mm." }, my: { short: "မိုး။", long: "မိုး ၁၀၀ မီလီမီတာ။" } };
  const r = await writeBulletin(facts, { project, hasKey: true, writeFn: async () => ({ raw: "{}", texts: bad }), log: silent });
  assert.deepEqual(r.template_fallbacks, ["en_long"]);
  assert.equal(r.texts.en.short, "Rain.");
  assert.doesNotMatch(r.texts.en.long, /12345/);
});

test("Claude path: too-long text is truncated at a sentence boundary", async () => {
  const facts = busyFacts();
  const long = "Very heavy rain in Myitkyina today. ".repeat(10);
  const texts = { en: { short: long, long: "Ok." }, my: { short: "မိုး။", long: "မိုး။" } };
  const r = await writeBulletin(facts, { project, hasKey: true, writeFn: async () => ({ raw: "{}", texts }), log: silent });
  assert.ok(graphemeLength(r.texts.en.short) <= 200);
  assert.match(r.texts.en.short, /today\.$/);
});

test("Claude API error falls back to the template", async () => {
  const r = await writeBulletin(calmFacts, { project, hasKey: true, writeFn: async () => { throw new Error("network"); }, log: silent });
  assert.equal(r.writer, "template");
});
