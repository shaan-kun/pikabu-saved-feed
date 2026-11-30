"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");

function read(relativePath) {
  return fs.readFileSync(path.join(root, relativePath), "utf8");
}

test("Chrome build uses an MV3 service worker and drops Firefox keys", async () => {
  const { createChromeManifest } = await import("../scripts/build.mjs");
  const base = JSON.parse(read("manifest.json"));
  const overrides = JSON.parse(read("manifest.chrome.json"));
  const chrome = createChromeManifest(base, overrides);

  assert.equal(chrome.manifest_version, 3);
  assert.equal(chrome.background.service_worker, "src/background.js");
  assert.equal(chrome.background.scripts, undefined);
  assert.equal(chrome.browser_specific_settings, undefined);
  assert.ok(Number(chrome.minimum_chrome_version) >= 111);
  assert.deepEqual(chrome.content_scripts, base.content_scripts);
  assert.deepEqual(chrome.host_permissions, base.host_permissions);
});

test("extension sources use the browser/chrome shim", () => {
  for (const file of ["src/background.js", "src/content.js"]) {
    const source = read(file);

    assert.match(source, /globalThis\.browser \?\? globalThis\.chrome/);
    assert.doesNotMatch(source, /(?<![\w.])browser\./);
    assert.doesNotMatch(source, /(?<![\w.])chrome\./);
  }
});

test("package version matches the manifest version", () => {
  const pkg = JSON.parse(read("package.json"));
  const manifest = JSON.parse(read("manifest.json"));

  assert.equal(pkg.version, manifest.version);
});
