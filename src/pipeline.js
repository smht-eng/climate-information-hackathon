// Daily pipeline: fetch -> rules -> facts -> write -> validate -> audio -> save.
//
//   node src/pipeline.js                 # today's bulletin (Myanmar date)
//   node src/pipeline.js --date 2026-11-28
//   node src/pipeline.js --no-audio
//
// Output: bulletins/YYYY-MM-DD.json and audio/YYYY-MM-DD.mp3 (if TTS is set up).

import { mkdirSync, writeFileSync, existsSync, readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { loadConfig, rootPath } from "./lib/config.js";
import { bulletinDate } from "./lib/time.js";
import { runFetchers } from "./fetchers/index.js";
import { buildFacts } from "./rules/engine.js";
import { writeBulletin } from "./writer/index.js";
import { getProvider } from "./tts/index.js";

export async function createBulletin({ today, config = loadConfig(), get, writeOpts = {}, audio = true, log = console.log } = {}) {
  const { project } = config;
  const results = await runFetchers(config, { today, get });
  for (const [id, r] of Object.entries(results)) {
    log(`source ${id}: ${r.status}${r.error ? ` (${r.error})` : ""}`);
  }
  const facts = buildFacts(results, config, { today });
  const written = await writeBulletin(facts, { project, log, ...writeOpts });

  let audioInfo = { status: "not generated", path: null };
  if (audio) {
    const tts = getProvider(project);
    if (tts.available()) {
      try {
        const mp3 = await tts.synthesize(written.texts.my.long);
        mkdirSync(rootPath("audio"), { recursive: true });
        writeFileSync(rootPath(`audio/${today}.mp3`), mp3);
        audioInfo = { status: "ok", path: `audio/${today}.mp3`, provider: tts.name, voice: project.tts.voice, bytes: mp3.length };
      } catch (err) {
        log(`audio failed: ${err.message}`);
        audioInfo = { status: "failed", path: null, error: err.message };
      }
    } else {
      audioInfo = { status: "not configured", path: null };
    }
  }

  return {
    date: today,
    project: project.name,
    status: "published",
    generated_at: new Date().toISOString(),
    edited_by_human: false,
    writer: written.writer,
    template_fallbacks: written.template_fallbacks,
    text: written.texts,
    disclaimer: { en: project.writer.disclaimer_en, my: project.writer.disclaimer_my },
    audio: audioInfo,
    sources: facts.sources_used.map(({ source_name, dataset, url, data_valid_time, fetched_at }) => ({ source_name, dataset, url, data_valid_time, fetched_at })),
    sources_unavailable: facts.sources_unavailable.map(({ source_name, error }) => ({ source_name, error })),
    facts,
  };
}

export function saveBulletin(bulletin) {
  mkdirSync(rootPath("bulletins"), { recursive: true });
  const file = rootPath(`bulletins/${bulletin.date}.json`);
  // Never overwrite a bulletin an editor has changed or put on hold.
  if (existsSync(file)) {
    const prev = JSON.parse(readFileSync(file, "utf8"));
    if (prev.edited_by_human || prev.status === "held") {
      console.log(`bulletins/${bulletin.date}.json was edited or held by an editor; not overwriting`);
      return file;
    }
  }
  writeFileSync(file, JSON.stringify(bulletin, null, 2));
  return file;
}

async function notifyFailure(message) {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chat = process.env.TELEGRAM_CHAT_ID;
  if (!token || !chat) return;
  try {
    await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: chat, text: message.slice(0, 3500) }),
    });
  } catch {
    // Alerting must never hide the original failure.
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const dateArg = args.includes("--date") ? args[args.indexOf("--date") + 1] : null;
  const today = dateArg ?? bulletinDate();
  try {
    const bulletin = await createBulletin({ today, audio: !args.includes("--no-audio") });
    const file = saveBulletin(bulletin);
    console.log(`\nSaved ${file}\nwriter: ${bulletin.writer}, hazards: ${bulletin.facts.hazards.length}, audio: ${bulletin.audio.status}`);
    console.log(`\n[en short] ${bulletin.text.en.short}\n[my short] ${bulletin.text.my.short}`);
    if (bulletin.sources_unavailable.length) {
      await notifyFailure(`Fork Transmission ${today}: published, but sources unavailable: ${bulletin.sources_unavailable.map((s) => s.source_name).join(", ")}`);
    }
  } catch (err) {
    console.error(err);
    await notifyFailure(`Fork Transmission ${today}: bulletin FAILED: ${err.message}`);
    process.exit(1);
  }
}
