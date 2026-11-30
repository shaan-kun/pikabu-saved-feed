#!/usr/bin/env node
// Builds Firefox and Chrome packages from one source tree.
//
// The root manifest.json is the Firefox manifest. manifest.chrome.json
// holds the Chrome-only overrides; createChromeManifest() merges them and
// drops Firefox-specific keys.

import { spawnSync } from "node:child_process";
import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DIST = path.join(ROOT, "dist");
const ARTIFACTS = path.join(ROOT, "web-ext-artifacts");

// Everything the extension needs at runtime.
const COPY_ENTRIES = ["src", "icons", "_locales", "LICENSE"];

async function readJson(relativePath) {
  return JSON.parse(await readFile(path.join(ROOT, relativePath), "utf8"));
}

export function createChromeManifest(base, overrides) {
  const manifest = structuredClone(base);
  delete manifest.browser_specific_settings;

  return { ...manifest, ...structuredClone(overrides) };
}

function referencedFiles(manifest) {
  const files = new Set();

  if (manifest.background?.service_worker) {
    files.add(manifest.background.service_worker);
  }

  for (const script of manifest.background?.scripts || []) {
    files.add(script);
  }

  for (const entry of manifest.content_scripts || []) {
    for (const script of entry.js || []) {
      files.add(script);
    }
    for (const stylesheet of entry.css || []) {
      files.add(stylesheet);
    }
  }

  for (const icon of Object.values(manifest.icons || {})) {
    files.add(icon);
  }

  files.add(`_locales/${manifest.default_locale}/messages.json`);

  return [...files];
}

async function buildVariant(name, manifest) {
  const target = path.join(DIST, name);
  await mkdir(target, { recursive: true });

  await writeFile(
    path.join(target, "manifest.json"),
    `${JSON.stringify(manifest, null, 2)}\n`
  );

  for (const entry of COPY_ENTRIES) {
    const source = path.join(ROOT, entry);
    if (existsSync(source)) {
      await cp(source, path.join(target, entry), { recursive: true });
    }
  }

  const missing = referencedFiles(manifest).filter(
    (file) => !existsSync(path.join(target, file))
  );

  if (missing.length > 0) {
    throw new Error(
      `${name}: manifest references missing files: ${missing.join(", ")}`
    );
  }

  return target;
}

function hasZip() {
  const probe = spawnSync("zip", ["-v"], { stdio: "ignore" });
  return !probe.error && probe.status === 0;
}

async function createZip(directory, artifactPath) {
  // zip updates existing archives, so remove the old one first.
  await rm(artifactPath, { force: true });

  const result = spawnSync("zip", ["-rq", artifactPath, "."], {
    cwd: directory,
    stdio: "inherit",
  });

  if (result.status !== 0) {
    throw new Error(`[build] failed to create ${artifactPath}`);
  }
}

export async function build() {
  const base = await readJson("manifest.json");
  const overrides = await readJson("manifest.chrome.json");
  const chromeManifest = createChromeManifest(base, overrides);

  if (!chromeManifest.background?.service_worker) {
    throw new Error("Chrome manifest must define background.service_worker");
  }

  if (chromeManifest.browser_specific_settings) {
    throw new Error("Chrome manifest must not contain browser_specific_settings");
  }

  await rm(DIST, { recursive: true, force: true });
  await mkdir(ARTIFACTS, { recursive: true });

  const variants = [
    ["firefox", structuredClone(base)],
    ["chrome", chromeManifest],
  ];
  const zipAvailable = hasZip();

  for (const [name, manifest] of variants) {
    const target = await buildVariant(name, manifest);
    console.log(`[build] ${name}: ${path.relative(ROOT, target)}`);

    if (!zipAvailable) {
      console.warn("[build] zip is not installed, skipping the archive");
      continue;
    }

    const artifact = path.join(
      ARTIFACTS,
      `pikabu-saved-feed-${name}-${manifest.version}.zip`
    );

    await createZip(target, artifact);
    console.log(`[build] ${name}: ${path.relative(ROOT, artifact)}`);
  }
}

const invokedDirectly =
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (invokedDirectly) {
  await build();
}
