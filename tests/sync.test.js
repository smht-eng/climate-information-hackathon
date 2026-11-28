// Sync job: upload scanning, publishing, take-down, and editor bulletin edits.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, readFileSync, existsSync, copyFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { processUploads, publishLibrary, exportLibrary, applyBulletinEdits } from "../src/sync/index.js";
import { loadConfig } from "../src/lib/config.js";
import { libraryBody, uploadBody, editorPage } from "../src/site/build.js";

const { project } = loadConfig();
const PDF = Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF");
const silent = () => {};

// In-memory stand-in for the Supabase client: tables + storage buckets.
function fakeSb(rows, files = {}) {
  const store = { library_items: rows.library_items ?? [], bulletin_overrides: rows.bulletin_overrides ?? [] };
  const buckets = { uploads: {}, library: {}, recordings: {}, ...files };
  const match = (row, query) =>
    query.split("&").filter((p) => /=(eq|neq|is|not)\./.test(p)).every((p) => {
      const [k, rest] = p.split("=");
      const [op, ...v] = rest.split(".");
      const val = v.join(".");
      if (op === "eq") return String(row[k]) === val;
      if (op === "neq") return String(row[k]) !== val;
      if (op === "is") return row[k] == null;
      if (op === "not") return row[k] != null;
      return true;
    });
  return {
    store, buckets,
    select: async (t, q) => (t === "library_public"
      ? store.library_items.filter((r) => r.status === "verified" && r.published_path).map(({ uploader_contact, ...r }) => r)
      : store[t].filter((r) => match(r, q))),
    update: async (t, filter, patch) => { store[t].filter((r) => match(r, filter)).forEach((r) => Object.assign(r, patch)); },
    download: async (b, p) => { if (!buckets[b][p]) throw Object.assign(new Error("404"), { status: 404 }); return buckets[b][p]; },
    upload: async (b, p, bytes) => { buckets[b][p] = bytes; },
    remove: async (b, ps) => { ps.forEach((p) => delete buckets[b][p]); },
  };
}

const tools = (verdict = "clean") => ({
  available: () => true,
  scan: () => verdict,
  clean: (file, out) => copyFileSync(file, out),
});

const item = (over = {}) => ({ id: "11111111-1111-1111-1111-111111111111", file_path: "pending/11111111-1111-1111-1111-111111111111.pdf", status: "pending", scan_status: null, published_path: null, title: "Report", year: 2025, language: "en", uploader_contact: "me@example.org", ...over });

test("clean upload is scanned, cleaned and marked clean (still pending)", async () => {
  const it = item();
  const sb = fakeSb({ library_items: [it] }, { uploads: { [it.file_path]: PDF } });
  assert.equal(await processUploads(sb, tools("clean"), silent), true);
  assert.equal(it.scan_status, "clean");
  assert.equal(it.status, "pending");
  assert.ok(it.file_size > 0);
});

test("infected upload is deleted and rejected", async () => {
  const it = item();
  const sb = fakeSb({ library_items: [it] }, { uploads: { [it.file_path]: PDF } });
  await processUploads(sb, tools("infected"), silent);
  assert.equal(it.status, "rejected");
  assert.equal(it.reject_reason, "Failed malware scan");
  assert.equal(sb.buckets.uploads[it.file_path], undefined);
});

test("a file that is not really a PDF is rejected", async () => {
  const it = item();
  const sb = fakeSb({ library_items: [it] }, { uploads: { [it.file_path]: Buffer.from("MZ\x90 not a pdf") } });
  await processUploads(sb, tools("clean"), silent);
  assert.equal(it.status, "rejected");
  assert.equal(it.reject_reason, "Not a valid PDF");
});

test("without scan tools nothing is marked clean", async () => {
  const it = item();
  const sb = fakeSb({ library_items: [it] }, { uploads: { [it.file_path]: PDF } });
  await processUploads(sb, { available: () => false }, silent);
  assert.equal(it.scan_status, null);
});

test("verified + clean is published; rejected later is taken down", async () => {
  const it = item({ status: "verified", scan_status: "clean" });
  const sb = fakeSb({ library_items: [it] }, { uploads: { [it.file_path]: PDF } });
  await publishLibrary(sb, silent);
  assert.equal(it.published_path, `library/${it.id}.pdf`);
  assert.ok(sb.buckets.library[`${it.id}.pdf`]);

  it.status = "rejected";
  await publishLibrary(sb, silent);
  assert.equal(it.published_path, null);
  assert.equal(sb.buckets.library[`${it.id}.pdf`], undefined);
});

test("verified but not yet scanned is never published", async () => {
  const it = item({ status: "verified", scan_status: null });
  const sb = fakeSb({ library_items: [it] }, { uploads: { [it.file_path]: PDF } });
  await publishLibrary(sb, silent);
  assert.equal(it.published_path, null);
});

test("library export leaves out the uploader's contact", async () => {
  const it = item({ status: "verified", scan_status: "clean", published_path: "library/x.pdf" });
  const sb = fakeSb({ library_items: [it] });
  const file = path.join(mkdtempSync(path.join(tmpdir(), "ft-lib-")), "library.json");
  assert.equal(await exportLibrary(sb, file), true);
  const rows = JSON.parse(readFileSync(file, "utf8"));
  assert.equal(rows.length, 1);
  assert.equal(rows[0].uploader_contact, undefined);
  assert.equal(await exportLibrary(sb, file), false, "no change the second time");
});

test("editor edits are applied to the bulletin file, once", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "ft-b-"));
  const b = { date: "2026-11-28", status: "published", edited_by_human: false, text: { en: { short: "a", long: "b" }, my: { short: "c", long: "d" } }, audio: { status: "not configured" } };
  writeFileSync(path.join(dir, "2026-11-28.json"), JSON.stringify(b));
  const o = { bulletin_date: "2026-11-28", text: { en: { short: "Edited", long: "Edited long" }, my: { short: "ပြင်ပြီး", long: "ပြင်ပြီး" } }, status: "held", regenerate_audio: false, recorded_audio_path: null, editor_name: "Editor A", updated_at: "2026-11-28T01:00:00Z" };
  const sb = fakeSb({ bulletin_overrides: [o] });
  const tts = { name: "none", available: () => false };
  assert.equal(await applyBulletinEdits(sb, { project, log: silent, tts, dir }), true);
  const after = JSON.parse(readFileSync(path.join(dir, "2026-11-28.json"), "utf8"));
  assert.equal(after.text.en.short, "Edited");
  assert.equal(after.status, "held");
  assert.equal(after.edited_by_human, true);
  assert.equal(after.edited_by, "Editor A");
  assert.equal(await applyBulletinEdits(sb, { project, log: silent, tts, dir }), false, "not applied twice");
});

test("public library page shows verified items and no contact details", () => {
  const html = libraryBody(project, [{ id: "x", title: "Floods in Kachin", author_org: "Group", year: 2025, language: "en", description: "About floods.", topic: "Floods", region: "Kachin", published_path: "library/x.pdf", file_size: 2097152 }]);
  assert.match(html, /Floods in Kachin/);
  assert.match(html, /storage\/v1\/object\/public\/library\/x\.pdf/);
  assert.match(html, /2\.0 MB/);
  assert.doesNotMatch(html, /uploader_contact/);
});

test("upload and editor pages carry only the public key", () => {
  const up = uploadBody(project);
  const ed = editorPage(project);
  for (const html of [up, ed]) {
    assert.match(html, /sb_publishable_/);
    assert.doesNotMatch(html, /sb_secret_|service_role/);
  }
  assert.match(up, /name="website"/, "honeypot field");
  assert.match(ed, /noindex/);
});
