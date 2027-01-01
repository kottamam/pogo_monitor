const assert = require("node:assert/strict");
const test = require("node:test");
const { parseSpawnMessage } = require("../src/parser");

test("parses a city following the US flag in a Catch 'Em All message", () => {
  const parsed = parseSpawnMessage(
    ":831: Wooloo :male: ?\n:iv: 100.00 (15/15/15) :cp: 137 :lvl: 7 :size: M\n:dsp: 4 minutes ago\nTackle :Normal: Payback :Dark:\nAustin, United States :flag_us:\n:500: #1188 Dubwool CP 494 LVL 8\nBy Catch'emAll-#09"
  );

  assert.equal(parsed.rawLocation, "Austin, United States");
  assert.equal(parsed.name, "Wooloo");
  assert.equal(parsed.stats.cp, "137");
  assert.equal(parsed.stats.lvl, 7);
});

test("does not mistake Catch 'Em All metadata for a location", () => {
  const parsed = parseSpawnMessage(
    "🇺🇸 :500: #463 Doduo :iv: 100.00 (15/15/15) CP 446"
  );

  assert.equal(parsed, null);
});

test("does not treat the Catch 'Em All reveal-coordinates footer as a location", () => {
  const parsed = parseSpawnMessage(
    "🇺🇸 By Catch'emAll-#02🔍 Reveal Coords,ceasmallSupport Us"
  );

  assert.equal(parsed, null);
});

test("preserves PokeXperience city parsing before its timestamp and Pokemon data", () => {
  const parsed = parseSpawnMessage(
    "🇺🇸 St. Louis, Missouri at 12:24859 Impidimp :Dark: IV 100.00"
  );

  assert.equal(parsed.rawLocation, "St. Louis, Missouri");
  assert.equal(parsed.name, "Impidimp");
});

test("prefers coordinates when a US spawn includes them", () => {
  const parsed = parseSpawnMessage("🇺🇸 38.6270, -90.1994 :500: #463 Doduo");

  assert.deepEqual(parsed.rawCoords, { lat: 38.627, lon: -90.1994 });
  assert.equal(parsed.rawLocation, null);
});
