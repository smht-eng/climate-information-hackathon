# Fork Transmission

A simple, low-bandwidth website that publishes a daily climate and disaster bulletin for **northern and eastern Myanmar** (Kachin, northern Shan, Kayah/Karenni, Kayin and nearby), in **Burmese and English**, at **07:00 Myanmar Time**. Every bulletin lists its sources so anyone can check it.

Built for environmental leaders, civil society groups, local newsrooms and community members on slow connections, old Android phones and VPNs, who forward content through Facebook, Telegram, Viber and Signal.

> **Status: Tier 1 working.** The daily pipeline, rules, writer, static site, feeds and tests run with zero sign-ups. Audio, the Claude writer, the research library, uploads and editor tools need accounts or a backend (see [What's not built yet](#whats-not-built-yet)).

## How it works

```
fetchers (one per source) ──► rules engine ──► facts JSON ──► writer ──► checks ──► bulletin JSON ──► static site
                                                                │                       │
                                                      Claude API or template      audio (Azure TTS)
```

1. **Fetchers** (`src/fetchers/`) pull each source and return the same shape: `{source_name, dataset, url, fetched_at, data_valid_time, values, status}`. A failed source is marked `unavailable`; the bulletin still publishes and says which source was missing. Values are never filled in.
2. **Rules** (`src/rules/engine.js`) apply the thresholds in `config/thresholds.yaml` and produce one facts object: hazards (with level, place, day, values, and **high / medium confidence**), a calm-day overview, and the sources used.
3. **Writer** (`src/writer/`) turns only the facts into a short text (≤ 200 characters) and a long text (≤ 1,000), in Burmese and English. Burmese length is counted in grapheme clusters. Every number in the text must appear in the facts; text that fails is retried, then truncated at a sentence end, then replaced by the template version.
4. **Audio** (`src/tts/`) reads the long Burmese text with Azure neural TTS into a small mono MP3.
5. **Site** (`src/site/build.js`) builds plain HTML into `dist/`: Today, Archive, a page per day, About & sources, plain-text and JSON versions, an RSS feed, and an offline service worker.

## Data sources (Tier 1, no sign-ups)

| Source | Used for |
|---|---|
| Open-Meteo forecast, ECMWF IFS + NOAA GFS models | Heat, rain (two models give the confidence level) |
| Open-Meteo Global Flood API (GloFAS v4) | River flood forecast vs. percentiles since 1984 |
| Open-Meteo Historical Weather (ERA5) | 1991–2020 baselines for "hotter than normal" and heat waves |
| Open-Meteo Air Quality (Copernicus CAMS) | Smoke / haze PM2.5 |
| USGS earthquake feed | Earthquakes |
| GDACS | Major disaster events |
| Thai Meteorological Department open data | Cross-check along the Thai border (never a forecast for Myanmar towns) |
| Open-Meteo forecast for 10 places across the border | "Nearby" watch: very heavy rain, extreme heat, damaging wind in Yunnan, Laos, Thailand, NE India, Bangladesh |
| GloFAS at 3 Mekong points | Daily Mekong status: flow vs. normal for this month, and the 7-day trend |
| GDACS (wider box) | Tropical cyclones in the Bay of Bengal, Andaman Sea and South China Sea; big disasters in neighbouring countries |

**Mekong and Nearby.** The Mekong points (Golden Triangle, the Myanmar–Laos border, and Jinghong upstream in China) are `group: mekong` entries under `rivers:` in `config/locations.yaml`. Places across the border are under `neighbours:`. Regional items are kept in a separate `regional` list in the facts, shown under "Nearby", and never presented as forecasts for Myanmar towns. GloFAS does not see dam releases in China; for observed Mekong water levels, apply to the Mekong River Commission for an API key (their data API needs one).

## Setup

Needs **Node.js 20+**.

```bash
npm install
npm test                      # 60 tests, all offline (saved sample responses)
npm run baselines             # monthly job: flood percentiles + climate baselines (slow, ~20 min)
npm run bulletin              # today's bulletin -> bulletins/YYYY-MM-DD.json (+ audio/ if TTS is set up)
npm run site                  # build dist/
node scripts/serve.js         # preview dist/ at http://localhost:4173
```

Options: `node src/pipeline.js --date 2026-11-28 --no-audio`.

### Environment variables

All optional. Copy `.env.example` and set what you have, or add them as **GitHub Actions secrets**.

| Variable | What it turns on |
|---|---|
| `ANTHROPIC_API_KEY` | Claude writes the bulletin text (otherwise the built-in templates do) |
| `AZURE_SPEECH_KEY`, `AZURE_SPEECH_REGION` | Burmese audio |
| `TMD_UID`, `TMD_UKEY` | Your own TMD open-data key (a public demo key is used otherwise) |
| `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` | Admin alert when a run fails or a source is down |

## Common changes

**Add a location.** Add an entry under `towns:` or `rivers:` in `config/locations.yaml` (id, English and Burmese name, state, lat, lon, and `hilly` for towns). Check the coordinates. Then run `npm run baselines` so the new place gets a climate baseline or flood percentiles (river points are snapped to the modelled river automatically).

**Change a threshold.** Edit `config/thresholds.yaml`. The About page updates on the next site build.

**Switch a source on or off.** Set its flag under `sources:` in `config/project.yaml`.

**Rename the project.** Change `name` (and `name_my`, taglines, `site_url`) in `config/project.yaml`.

**Change the wording.** Hazard labels and practical actions are in `src/writer/phrases.js`. Keep actions free of numbers.

**Change the Claude model or the voice.** `writer.model` and `tts.voice` in `config/project.yaml`.

## Research library, uploads and editors (Supabase)

- **Upload** (`/upload.html`): anyone can send a PDF (max 20 MB) with title, author/organization, year, language, description, source link and an optional contact. It goes to a private `uploads/pending/` folder and a `pending` record. A hidden honeypot field stops simple bots; the database limits uploads to 30 an hour. No IP addresses are stored.
- **Sync job** (`src/sync/index.js`, every 15 minutes): scans each new upload with ClamAV, removes hidden file details (exiftool + qpdf rewrite), and marks it clean. Infected or non-PDF files are deleted and rejected. Verified files are copied to the public `library` bucket; anything rejected later is taken down. Editor bulletin edits are copied into `bulletins/`.
- **Library** (`/library.html`): verified items only, with search and filters (topic, region, language, year). Uploader contacts are never published.
- **Editors** (`/editor/`): sign in, edit any bulletin's text (with live character counts), hold or re-publish it, re-generate audio or upload a recorded voice MP3, moderate the library (open the cleaned PDF, edit details, verify, reject with a reason), and read the edit log (who, when, what changed).

Who can do what is enforced by row-level security in the database (`supabase/schema.sql`), not by the web pages.

### One-time setup

1. **Create the tables:** Supabase dashboard → **SQL Editor** → New query → paste all of `supabase/schema.sql` → **Run**.
2. **Turn off public sign-ups:** **Authentication → Sign In / Providers** → turn off **Allow new users to sign up**. Editors are added by an admin only.
3. **Add an editor:** **Authentication → Users → Add user → Create new user** (email + password, tick *Auto confirm*). Then in the SQL Editor run:
   ```sql
   insert into public.editors (user_id, name)
   select id, 'Editor name' from auth.users where email = 'editor@example.org';
   ```
4. **Give GitHub the secret key:** **Project Settings → API Keys** → copy the **secret** key (`sb_secret_…`), then
   ```bash
   gh secret set SUPABASE_SECRET_KEY --repo smht-eng/climate-information-hackathon
   ```
   Never put the secret key in `config/` or in the browser. The URL and publishable key in `config/project.yaml` are public by design.

## Schedule (GitHub Actions)

- `.github/workflows/daily.yml` runs at 00:00 UTC (06:30 MMT), builds the bulletin, commits it to `bulletins/`, builds the site and deploys it to GitHub Pages. GitHub can start scheduled runs a few minutes late.
- `.github/workflows/monthly.yml` refreshes `data/` (baselines and flood percentiles) on the 1st of each month.
- `.github/workflows/sync.yml` runs every 15 minutes: library uploads and editor changes (see above). It does nothing until `SUPABASE_SECRET_KEY` is set.
- `.github/workflows/test.yml` runs the tests on every push.

Scheduled workflows only run from the default branch (`main`). GitHub Pages must be set to **Source: GitHub Actions** in the repository settings.

## Confidence

- **High:** both weather models agree (ECMWF and GFS), or a single model is backed by a cross-check (TMD heavy-rain warning on the Thai side, the GloFAS ensemble's upper quartile, or smoke on two days running). Observed events (earthquakes, GDACS) are high.
- **Medium:** only one model crosses the threshold. The text says "possible".

## Limits

GloFAS is a ~5 km global model built for larger rivers; it can miss flash floods in small mountain streams. CAMS air quality is ~45 km. Forecasts can be wrong; the bulletin always tells readers to check local conditions and trusted local leaders.

## What's not built yet

- **Tier 2 sources:** NASA FIRMS fire hotspots, NASA LHASA landslide nowcast, NASA GPM IMERG observed rain, ReliefWeb reports. Rules for landslide and fire are in `config/thresholds.yaml`; fetchers need keys.
- **Tier 3 sources:** Google Flood Forecasting API, Myanmar DMH scraper, ERA5-Land via Earth Engine, Mekong River Commission observed water levels (needs an MRC API key).
- **Official warnings from neighbouring weather services:** the WMO/IFRC Alert Hub CAP feeds for Myanmar, Thailand, Laos, Bangladesh and India exist but currently only hold a 2015 test message, so they are not used.
- **Editor review window** (draft at 06:15, auto-publish at 07:00 unless held): editors can hold or edit any bulletin after it is published, and the pipeline never overwrites a bulletin marked `edited_by_human` or `held`, but there is no pre-publication draft step yet.
- **Burmese review:** the Burmese labels, actions and page text were drafted by an AI and need a native speaker's review. Burmese place names should be checked against MIMU place-name data.

## Licences and attribution

Open-Meteo data is CC BY 4.0. Air quality contains modified Copernicus Atmosphere Monitoring Service information. River discharge: GloFAS, Copernicus Emergency Management Service. USGS data is public domain. GDACS: UN / European Commission JRC. Thai Meteorological Department open data. See the site's About page for the full list.

This is an independent community project. It is not, and must not look like, a government or official agency.
