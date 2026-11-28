import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadConfig } from "../src/lib/config.js";

const here = path.dirname(fileURLToPath(import.meta.url));

export const fixture = (name) => readFileSync(path.join(here, "fixtures", name), "utf8");

// The saved samples cover 2 towns and 1 river point, so tests use a config
// trimmed to match. Everything else comes from the real config files.
export function testConfig() {
  const config = loadConfig();
  return {
    ...config,
    locations: {
      towns: config.locations.towns.filter((t) => ["myitkyina", "bhamo"].includes(t.id)),
      rivers: config.locations.rivers.filter((r) => r.id === "ayeyarwady_myitkyina"),
      neighbours: config.locations.neighbours.filter((n) => ["ruili", "chiang_rai"].includes(n.id)),
    },
  };
}

export const meta = { url: "https://example.test/", fetchedAt: "2026-11-28T00:00:00.000Z", today: "2026-11-28" };
