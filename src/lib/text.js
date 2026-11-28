// Text length helpers. Burmese is counted by grapheme clusters (what a reader
// sees as one character), not bytes or code points: a single Burmese syllable
// is often 3-5 code points.

const segmenter = new Intl.Segmenter("my", { granularity: "grapheme" });

export function graphemeLength(text) {
  let n = 0;
  for (const _ of segmenter.segment(text)) n++;
  return n;
}

function graphemes(text) {
  return Array.from(segmenter.segment(text), (s) => s.segment);
}

// Sentence enders: Burmese ။ (U+104B), plus . ! ? for English.
const SENTENCE_END = /[။.!?]/;

// Truncate to at most `max` graphemes, cutting at the last sentence boundary
// that fits. Falls back to a word boundary, then a hard cut with an ellipsis.
export function truncateAtSentence(text, max) {
  if (graphemeLength(text) <= max) return text;
  const g = graphemes(text);
  const head = g.slice(0, max);
  for (let i = head.length - 1; i > 0; i--) {
    if (SENTENCE_END.test(head[i])) return head.slice(0, i + 1).join("").trim();
  }
  const cut = head.slice(0, max - 1);
  for (let i = cut.length - 1; i > max * 0.6; i--) {
    if (/\s/.test(cut[i])) return cut.slice(0, i).join("").trim() + "…";
  }
  return cut.join("").trim() + "…";
}

// Zawgyi is a legacy, non-Unicode Burmese encoding. A few code points and
// sequences only appear in Zawgyi text; reject output that contains them.
// (Heuristic: U+1031 at the start of a word, or Zawgyi-only stacked forms.)
const ZAWGYI_HINTS = /(^|\s)ေ|[ၚၠ-႗]/;

export function looksLikeZawgyi(text) {
  return ZAWGYI_HINTS.test(text);
}

// Every number written in the text (Latin or Burmese digits), normalised to
// Latin digits. Used to check the writer did not invent numbers.
const MY_DIGITS = "၀၁၂၃၄၅၆၇၈၉";

export function toLatinDigits(text) {
  return text.replace(/[၀-၉]/g, (d) => String(MY_DIGITS.indexOf(d)));
}

export function extractNumbers(text) {
  const latin = toLatinDigits(text);
  return (latin.match(/\d+(?:\.\d+)?/g) || []).map(Number);
}
