// Picks a writer, validates the output, retries, and falls back safely.
//
// Order: Claude (if ANTHROPIC_API_KEY is set and provider is "claude") with up
// to 2 retries for length / invented numbers; a text that is only too long is
// then truncated at a sentence boundary; anything still failing is replaced by
// the template writer's text for that field.

import { writeTemplate } from "./template.js";
import { writeWithClaude } from "./claude.js";
import { checkBulletin } from "./validate.js";
import { truncateAtSentence } from "../lib/text.js";

const FIELDS = [["en", "short"], ["en", "long"], ["my", "short"], ["my", "long"]];

function listProblems(report) {
  const out = [];
  for (const [lang, kind] of FIELDS) {
    for (const p of report[lang][kind]) out.push(`${lang}_${kind}: ${p}`);
  }
  return out;
}

export async function writeBulletin(facts, { project, writeFn = writeWithClaude, hasKey = !!process.env.ANTHROPIC_API_KEY, log = console.log } = {}) {
  const w = project.writer;
  const limits = { shortMax: w.short_max, longMax: w.long_max };
  const template = writeTemplate(facts);

  if (w.provider !== "claude" || !hasKey) {
    return finalize(template, template, facts, limits, "template", log);
  }

  let attempt = null;
  let feedback = null;
  for (let i = 0; i < 3; i++) {
    try {
      attempt = await writeFn(facts, { model: w.model, ...limits, feedback });
    } catch (err) {
      log(`writer: Claude call failed (${err.message}); using template`);
      return finalize(template, template, facts, limits, "template", log);
    }
    const problems = listProblems(checkBulletin(attempt.texts, facts, limits));
    if (!problems.length) return finalize(attempt.texts, template, facts, limits, "claude", log);
    log(`writer: attempt ${i + 1} problems: ${problems.join("; ")}`);
    feedback = { previous: attempt.raw, problems };
  }
  return finalize(attempt.texts, template, facts, limits, "claude", log);
}

function finalize(texts, template, facts, limits, writer, log) {
  const out = { en: { ...texts.en }, my: { ...texts.my } };
  const fallbacks = [];
  for (const [lang, kind] of FIELDS) {
    const max = kind === "short" ? limits.shortMax : limits.longMax;
    let problems = checkBulletin(out, facts, limits)[lang][kind];
    if (problems.length && problems.every((p) => p.startsWith("too long"))) {
      out[lang][kind] = truncateAtSentence(out[lang][kind], max);
      problems = checkBulletin(out, facts, limits)[lang][kind];
    }
    if (problems.length && out[lang][kind] !== template[lang][kind]) {
      log(`writer: ${lang}_${kind} replaced by template (${problems.join("; ")})`);
      out[lang][kind] = truncateAtSentence(template[lang][kind], max);
      fallbacks.push(`${lang}_${kind}`);
    } else if (problems.length) {
      out[lang][kind] = truncateAtSentence(out[lang][kind], max);
    }
  }
  return { texts: out, writer, template_fallbacks: fallbacks };
}
