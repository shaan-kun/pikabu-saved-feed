"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");

function read(relativePath) {
  return fs.readFileSync(path.join(root, relativePath), "utf8");
}

const en = JSON.parse(read("_locales/en/messages.json"));
const ru = JSON.parse(read("_locales/ru/messages.json"));
const manifest = JSON.parse(read("manifest.json"));

test("Russian locale covers all English keys", () => {
  for (const key of Object.keys(en)) {
    assert.ok(ru[key], `ru is missing ${key}`);
  }

  const extra = Object.keys(ru).filter((key) => !en[key]).sort();
  assert.deepEqual(extra, ["frequencyNote_few", "frequencyNote_many"]);
});

test("all locale messages are non-empty", () => {
  for (const [locale, messages] of [
    ["en", en],
    ["ru", ru],
  ]) {
    for (const [key, value] of Object.entries(messages)) {
      assert.equal(typeof value.message, "string", `${locale}.${key}`);
      assert.ok(value.message.trim().length > 0, `${locale}.${key} is empty`);
    }
  }
});

test("Russian locale has all plural forms", () => {
  for (const key of [
    "frequencyNote_one",
    "frequencyNote_few",
    "frequencyNote_many",
    "frequencyNote_other",
  ]) {
    assert.ok(ru[key], `ru is missing ${key}`);
  }
});

test("plural forms required for counts 1-8 exist", () => {
  const enRules = new Intl.PluralRules("en");
  const ruRules = new Intl.PluralRules("ru");

  for (let count = 1; count <= 8; count += 1) {
    const enKey = `frequencyNote_${enRules.select(count)}`;
    const ruKey = `frequencyNote_${ruRules.select(count)}`;

    assert.ok(en[enKey], `en is missing ${enKey}`);
    assert.ok(ru[ruKey], `ru is missing ${ruKey}`);
  }
});

test("Russian plural categories are assigned as expected", () => {
  const rules = new Intl.PluralRules("ru");

  assert.equal(rules.select(1), "one");
  assert.equal(rules.select(2), "few");
  assert.equal(rules.select(3), "few");
  assert.equal(rules.select(4), "few");
  assert.equal(rules.select(5), "many");
  assert.equal(rules.select(8), "many");
});

test("all UI message keys used by the content script exist", () => {
  const source = read("src/content.js");
  const keys = new Set();

  for (const match of source.matchAll(/\bt\("([^"]+)"/g)) {
    keys.add(match[1]);
  }

  for (const match of source.matchAll(/getMessage\("([^"]+)"/g)) {
    keys.add(match[1]);
  }

  keys.add("frequencyNote_one");
  keys.add("frequencyNote_other");

  for (const key of keys) {
    assert.ok(en[key], `en is missing ${key}`);
    assert.ok(ru[key], `ru is missing ${key}`);
  }
});

test("LICENSE contains MIT and the copyright holder", () => {
  const license = read("LICENSE");
  assert.match(license, /^MIT License/m);
  assert.match(license, /Copyright \(c\) 2026 Shaan-kun/i);
});

test("manifest is localized and its icons exist", () => {  assert.equal(manifest.default_locale, "en");
  assert.equal(manifest.name, "__MSG_extName__");
  assert.equal(manifest.description, "__MSG_extDescription__");

  for (const file of Object.values(manifest.icons || {})) {
    assert.ok(fs.existsSync(path.join(root, file)), `${file} is missing`);
  }
});

test("source code comments and messages are in English", () => {
  const files = [
    "src/background.js",
    "src/content.js",
    "src/main-world.js",
    "src/mix-core.js",
    "test/mix-core.test.js",
  ];

  for (const file of files) {
    assert.ok(!/[А-Яа-яЁё]/.test(read(file)), `${file} contains Cyrillic`);
  }
});
