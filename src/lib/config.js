import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import YAML from "yaml";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

export function rootPath(...parts) {
  return path.join(ROOT, ...parts);
}

function readYaml(rel) {
  return YAML.parse(readFileSync(rootPath(rel), "utf8"));
}

export function loadConfig() {
  const project = readYaml("config/project.yaml");
  const locations = readYaml("config/locations.yaml");
  const thresholds = readYaml("config/thresholds.yaml");
  return { project, locations, thresholds };
}

export function readJsonIfExists(rel, fallback = null) {
  try {
    return JSON.parse(readFileSync(rootPath(rel), "utf8"));
  } catch {
    return fallback;
  }
}
