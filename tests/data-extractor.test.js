import test from "node:test";
import assert from "node:assert";
import {
  fetchExtractorConfig,
  loadBuiltInParsers,
  parseExtractorConfigs,
} from "../pages/data-extractor.js";

/**
 * @param {any[]} configs
 * @returns {Promise<import("../pages/data-extractor.js").Parser[]>}
 */
async function loadFromData(configs) {
  const url = "data:application/json," + encodeURIComponent(JSON.stringify(configs));
  return loadBuiltInParsers(url);
}

test("loadBuiltInParsers loads all valid entries", async () => {
  const configs = [
    {
      name: "Valid Parser",
      matches: ["keyword"],
      metadata: "(?<x>\\d+)",
      metadataFlags: "s",
    },
    {
      name: "Another Valid",
      matches: ["foo", "bar"],
      table: "(?<y>\\w+)",
      tableFlags: "g",
    },
  ];

  const parsers = await loadFromData(configs);
  assert.equal(parsers.length, 2);
  assert.equal(parsers[0].name, "Valid Parser");
  assert.equal(parsers[1].name, "Another Valid");
  assert.ok(parsers[0].metadata instanceof RegExp);
  assert.ok(parsers[1].table instanceof RegExp);
});

test("loadBuiltInParsers skips invalid entries and keeps valid ones", async () => {
  const configs = [
    {
      name: "Good One",
      matches: ["foo"],
      metadata: "(?<x>\\d+)",
    },
    {
      name: "Bad One",
      matches: [], // invalid: empty matches
      metadata: "(?<",
    },
    {
      name: "Good Two",
      matches: ["bar"],
      table: "(?<y>\\w+)",
    },
  ];

  const parsers = await loadFromData(configs);
  assert.equal(parsers.length, 2);
  assert.equal(parsers[0].name, "Good One");
  assert.equal(parsers[1].name, "Good Two");
});

test("loadBuiltInParsers returns empty array when all entries invalid", async () => {
  const configs = [
    { name: "", matches: [] }, // invalid: no name, no matches
    { matches: [] }, // invalid: no name
  ];

  const parsers = await loadFromData(configs);
  assert.equal(parsers.length, 0);
});

test("loadBuiltInParsers returns empty array for non-array JSON", async () => {
  const url = "data:application/json," + encodeURIComponent(JSON.stringify({ not: "an array" }));
  const parsers = await loadBuiltInParsers(url);
  assert.equal(parsers.length, 0);
});

test("loadBuiltInParsers returns empty array on fetch failure", async () => {
  const parsers = await loadBuiltInParsers("http://127.0.0.1:1/nonexistent.json");
  assert.equal(parsers.length, 0);
});

test("parseExtractorConfigs compiles valid entries and handles non-arrays", () => {
  const parsers = parseExtractorConfigs([
    { name: "Good", matches: ["x"] },
    { name: "", matches: [] },
  ]);
  assert.equal(parsers.length, 1);
  assert.equal(parsers[0].name, "Good");
  assert.deepEqual(parseExtractorConfigs({}), []);
  assert.deepEqual(parseExtractorConfigs(null), []);
  assert.deepEqual(parseExtractorConfigs("nope"), []);
});

test("fetchExtractorConfig returns JSON and rejects on network failure", async () => {
  const configs = [{ name: "A", matches: ["a"] }];
  const url = "data:application/json," + encodeURIComponent(JSON.stringify(configs));
  const loaded = await fetchExtractorConfig(url);
  assert.deepEqual(loaded, configs);
  await assert.rejects(() =>
    fetchExtractorConfig("http://127.0.0.1:1/nonexistent.json")
  );
});
