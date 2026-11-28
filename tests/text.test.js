import { test } from "node:test";
import assert from "node:assert/strict";
import { graphemeLength, truncateAtSentence, looksLikeZawgyi, extractNumbers } from "../src/lib/text.js";

test("Burmese is counted by grapheme clusters, not code points or bytes", () => {
  const word = "မြစ်ကြီးနား"; // Myitkyina
  assert.ok(word.length > graphemeLength(word), "fewer graphemes than code points");
  assert.ok(Buffer.byteLength(word) > word.length);
  // မြ = 1 cluster? Intl.Segmenter groups consonant + medial + vowel signs.
  assert.equal(graphemeLength("မြ"), 1);
});

test("English length is plain characters", () => {
  assert.equal(graphemeLength("Heavy rain"), 10);
});

test("truncate English at a sentence boundary", () => {
  const t = "Heavy rain in Putao today. Stay away from streams. Keep phones charged.";
  const out = truncateAtSentence(t, 55);
  assert.equal(out, "Heavy rain in Putao today. Stay away from streams.");
  assert.ok(graphemeLength(out) <= 55);
});

test("truncate Burmese at ။ and stay within the grapheme limit", () => {
  const s1 = "ယနေ့ ပူတာအိုတွင် မိုးသည်းထန်မည်။";
  const s2 = "ချောင်းများမှ ဝေးဝေးနေပါ။";
  const s3 = "ဖုန်းအားသွင်းထားပါ။";
  const t = `${s1} ${s2} ${s3}`;
  const max = graphemeLength(`${s1} ${s2}`) + 2;
  const out = truncateAtSentence(t, max);
  assert.equal(out, `${s1} ${s2}`);
  assert.ok(graphemeLength(out) <= max);
});

test("text already within the limit is unchanged", () => {
  assert.equal(truncateAtSentence("Short.", 200), "Short.");
});

test("truncate without sentence boundary still respects the limit", () => {
  const out = truncateAtSentence("word ".repeat(100), 50);
  assert.ok(graphemeLength(out) <= 50);
});

test("200 / 1000 limits hold for long Burmese input", () => {
  const long = "မိုးသည်းထန်မည်။ ".repeat(200);
  assert.ok(graphemeLength(truncateAtSentence(long, 200)) <= 200);
  assert.ok(graphemeLength(truncateAtSentence(long, 1000)) <= 1000);
});

test("Zawgyi detection: vowel sign E typed before the consonant", () => {
  assert.equal(looksLikeZawgyi("မေမေ"), false); // Unicode order
  assert.equal(looksLikeZawgyi("ေမ ေမ"), true); // Zawgyi visual order
});

test("numbers are extracted from Latin and Burmese digits", () => {
  assert.deepEqual(extractNumbers("၄၂°C and 55.5 µg"), [42, 55.5]);
});
