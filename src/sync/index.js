// Sync job (GitHub Actions, every 15 minutes). Needs SUPABASE_SECRET_KEY.
//
//   node src/sync/index.js --check   # prints needs_scan=true|false (to install scanners only when needed)
//   node src/sync/index.js           # full sync; prints changed=true|false
//
// 1. New uploads: malware scan (ClamAV), strip hidden file details (exiftool +
//    qpdf rewrite), mark clean. Infected files are deleted and rejected.
// 2. Verified uploads: copy the cleaned PDF to the public "library" bucket.
//    Rejected after publishing: remove from the public bucket.
// 3. Export the public library list to data/library.json.
// 4. Editor bulletin edits: copy into bulletins/YYYY-MM-DD.json (text,
//    held/published, recorded or re-generated audio).

import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { loadConfig, rootPath } from "../lib/config.js";
import { supabaseClient } from "../lib/supabase.js";
import { getProvider } from "../tts/index.js";

const has = (cmd) => {
  try { execFileSync(cmd, ["--version"], { stdio: "ignore" }); return true; } catch { return false; }
};

export function defaultTools() {
  return {
    available: () => has("clamscan") && has("exiftool") && has("qpdf"),
    // Returns "clean" or "infected". clamscan exits 1 when it finds something.
    scan(file) {
      try { execFileSync("clamscan", ["--no-summary", file], { stdio: "pipe" }); return "clean"; } catch (e) {
        if (e.status === 1) return "infected";
        throw new Error(`clamscan failed: ${e.stderr?.toString().slice(0, 200)}`);
      }
    },
    // exiftool blanks the metadata; qpdf rewrites the file so the old metadata
    // (kept by exiftool as a reversible incremental update) is really gone.
    clean(file, out) {
      execFileSync("exiftool", ["-all:all=", "-overwrite_original", "-q", file], { stdio: "pipe" });
      try { execFileSync("qpdf", ["--linearize", file, out], { stdio: "pipe" }); } catch (e) {
        if (e.status !== 3) throw e; // 3 = warnings only
      }
    },
  };
}

const isPdf = (buf) => buf.subarray(0, 5).toString("latin1") === "%PDF-";

export async function processUploads(sb, tools, log) {
  let changed = false;
  const pending = await sb.select("library_items", "select=id,file_path&status=eq.pending&scan_status=is.null&order=created_at.asc&limit=20");
  if (!pending.length) return changed;
  if (!tools.available()) {
    log(`${pending.length} upload(s) waiting, but scan tools are not installed here; skipping`);
    return changed;
  }
  const dir = mkdtempSync(path.join(tmpdir(), "ft-scan-"));
  try {
    for (const item of pending) {
      let bytes;
      try { bytes = await sb.download("uploads", item.file_path); } catch (e) {
        if (e.status === 400 || e.status === 404) {
          await sb.update("library_items", `id=eq.${item.id}`, { status: "rejected", reject_reason: "File missing (upload did not finish)", scan_status: "error" });
          changed = true;
          continue;
        }
        throw e;
      }
      const file = path.join(dir, `${item.id}.pdf`);
      const out = path.join(dir, `${item.id}.clean.pdf`);
      writeFileSync(file, bytes);
      const verdict = isPdf(bytes) ? tools.scan(file) : "infected";
      if (verdict !== "clean") {
        await sb.remove("uploads", [item.file_path]);
        await sb.update("library_items", `id=eq.${item.id}`, {
          status: "rejected", scan_status: "infected",
          reject_reason: isPdf(bytes) ? "Failed malware scan" : "Not a valid PDF",
        });
        log(`upload ${item.id}: rejected (${isPdf(bytes) ? "malware" : "not a PDF"})`);
        changed = true;
        continue;
      }
      tools.clean(file, out);
      const cleaned = readFileSync(out);
      await sb.upload("uploads", item.file_path, cleaned, "application/pdf");
      await sb.update("library_items", `id=eq.${item.id}`, { scan_status: "clean", file_size: cleaned.length });
      log(`upload ${item.id}: clean, ${cleaned.length} bytes after removing file details`);
      changed = true;
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  return changed;
}

export async function publishLibrary(sb, log) {
  let changed = false;
  const toPublish = await sb.select("library_items", "select=id,file_path&status=eq.verified&scan_status=eq.clean&published_path=is.null");
  for (const item of toPublish) {
    const bytes = await sb.download("uploads", item.file_path);
    const dest = `${item.id}.pdf`;
    await sb.upload("library", dest, bytes, "application/pdf");
    await sb.update("library_items", `id=eq.${item.id}`, { published_path: `library/${dest}` });
    log(`library: published ${item.id}`);
    changed = true;
  }
  // Rejected (or sent back to pending) after publishing: take it down.
  const toRemove = await sb.select("library_items", "select=id,published_path&status=neq.verified&published_path=not.is.null");
  for (const item of toRemove) {
    await sb.remove("library", [item.published_path.replace(/^library\//, "")]);
    await sb.update("library_items", `id=eq.${item.id}`, { published_path: null });
    log(`library: unpublished ${item.id}`);
    changed = true;
  }
  return changed;
}

export async function exportLibrary(sb, file = rootPath("data/library.json")) {
  const rows = await sb.select("library_public", "select=*&order=year.desc,title.asc");
  const next = JSON.stringify(rows, null, 2);
  const prev = existsSync(file) ? readFileSync(file, "utf8") : null;
  if (prev === next) return false;
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, next);
  return true;
}

export async function applyBulletinEdits(sb, { project, log, tts = getProvider(project), dir = rootPath("bulletins") }) {
  let changed = false;
  const overrides = await sb.select("bulletin_overrides", "select=*&order=bulletin_date.desc&limit=60");
  for (const o of overrides) {
    const file = path.join(dir, `${o.bulletin_date}.json`);
    if (!existsSync(file)) continue;
    const b = JSON.parse(readFileSync(file, "utf8"));
    const already = b.edited_at === o.updated_at && !o.regenerate_audio && !(o.recorded_audio_path && b.audio?.recorded_path !== o.recorded_audio_path);
    if (already) continue;
    b.text = o.text;
    b.status = o.status;
    b.edited_by_human = true;
    b.edited_by = o.editor_name ?? "an editor";
    b.edited_at = o.updated_at;
    const audioFile = rootPath(`audio/${o.bulletin_date}.mp3`);
    if (o.recorded_audio_path && b.audio?.recorded_path !== o.recorded_audio_path) {
      const mp3 = await sb.download("recordings", o.recorded_audio_path);
      mkdirSync(path.dirname(audioFile), { recursive: true });
      writeFileSync(audioFile, mp3);
      b.audio = { status: "ok", path: `audio/${o.bulletin_date}.mp3`, provider: "recorded", recorded_path: o.recorded_audio_path, bytes: mp3.length };
      log(`bulletin ${o.bulletin_date}: recorded audio added`);
    } else if (o.regenerate_audio) {
      if (tts.available()) {
        const mp3 = await tts.synthesize(o.text.my.long);
        mkdirSync(path.dirname(audioFile), { recursive: true });
        writeFileSync(audioFile, mp3);
        b.audio = { status: "ok", path: `audio/${o.bulletin_date}.mp3`, provider: tts.name, voice: project.tts.voice, bytes: mp3.length };
        log(`bulletin ${o.bulletin_date}: audio re-generated`);
      } else {
        log(`bulletin ${o.bulletin_date}: audio re-generation asked, but TTS is not set up`);
      }
      await sb.update("bulletin_overrides", `bulletin_date=eq.${o.bulletin_date}`, { regenerate_audio: false, updated_at: o.updated_at });
    }
    writeFileSync(file, JSON.stringify(b, null, 2));
    log(`bulletin ${o.bulletin_date}: editor changes applied (${o.status})`);
    changed = true;
  }
  return changed;
}

export async function runSync({ config = loadConfig(), sb, tools = defaultTools(), log = console.log } = {}) {
  const { project } = config;
  sb ??= supabaseClient({ url: project.supabase.url, key: process.env.SUPABASE_SECRET_KEY });
  const results = [
    await processUploads(sb, tools, log),
    await publishLibrary(sb, log),
    await exportLibrary(sb),
    await applyBulletinEdits(sb, { project, log }),
  ];
  return results.some(Boolean);
}

function output(key, value) {
  console.log(`${key}=${value}`);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `${key}=${value}\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { project } = loadConfig();
  if (!process.env.SUPABASE_SECRET_KEY) {
    console.log("SUPABASE_SECRET_KEY is not set; nothing to sync.");
    output("changed", false);
    output("needs_scan", false);
    process.exit(0);
  }
  const sb = supabaseClient({ url: project.supabase.url, key: process.env.SUPABASE_SECRET_KEY });
  if (process.argv.includes("--check")) {
    const pending = await sb.select("library_items", "select=id&status=eq.pending&scan_status=is.null&limit=1");
    output("needs_scan", pending.length > 0);
  } else {
    const changed = await runSync({ sb });
    output("changed", changed);
  }
}
