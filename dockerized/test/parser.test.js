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

test("extracts Pokemon names following a Pokédex number marker", () => {
  const parsed = parseSpawnMessage(
    "🇺🇸 Austin, United States :flag_us:\n:500: #463 Doduo CP 446 LVL 13 IV 100%"
  );

  assert.equal(parsed.name, "Doduo");
  assert.equal(parsed.dexNum, 463);
  assert.equal(parsed.rawLocation, "Austin, United States");
});

test("uses the species Pokédex number, not a preceding size-tier number", () => {
  const parsed = parseSpawnMessage(
    "🇺🇸 Austin, United States :flag_us:\n:1500: #648 Xatu CP 1563 LVL 25"
  );

  assert.equal(parsed.name, "Xatu");
  assert.equal(parsed.dexNum, 648);
});

test("extracts Pokemon names from numbered PokeXperience alerts", () => {
  const parsed = parseSpawnMessage(
    "4_ Charmander :Fire: :100: :LVL: 21 :CP: 588 :male_sign: :flag_us: Nashville :DSP: in 25 minutes :sunny:"
  );

  assert.equal(parsed.name, "Charmander");
  assert.equal(parsed.dexNum, null);
  assert.equal(parsed.rawLocation, "Nashville");
  assert.equal(parsed.stats.iv, "100%");
  assert.equal(parsed.stats.lvl, 21);
  assert.equal(parsed.stats.cp, "588");
});

test("parses compact US-channel alerts with name, level, CP, location, and timer", () => {
  const alert = "Rattata-Alola 16 336 Calumet Park in 18 minutes";
  const parsed = parseSpawnMessage(alert, [], { assumeUS: true });

  assert.equal(parsed.name, "Rattata-Alola");
  assert.equal(parsed.rawLocation, "Calumet Park");
  assert.equal(parsed.stats.lvl, 16);
  assert.equal(parsed.stats.cp, "336");
  assert.equal(parsed.stats.dsp, "DSP: in 18 minutes");
});

test("does not assume unmarked compact spawn text is US without US channel context", () => {
  assert.equal(
    parseSpawnMessage("Rattata-Alola 16 336 Calumet Park in 18 minutes"),
    null
  );
});

test("includes source diagnostics only when the Pokemon name is unresolved", () => {
  const unresolved = parseSpawnMessage(
    "🇺🇸 Nashville :flag_us: CP 300",
    [{ alt: ":weather_sunny:", src: "https://cdn.discordapp.com/emojis/123.png" }]
  );
  const resolved = parseSpawnMessage(
    "4_ Charmander :Fire: :100: :LVL: 21 :CP: 588 :flag_us: Nashville"
  );

  assert.equal(unresolved.name, "100% IV Pokemon");
  assert.equal(unresolved.parseDebug.rawMessage, "🇺🇸 Nashville :flag_us: CP 300");
  assert.deepEqual(unresolved.parseDebug.emojiAltLabels, [":weather_sunny:"]);
  assert.deepEqual(unresolved.parseDebug.emojiAssets, [
    { alt: ":weather_sunny:", src: "https://cdn.discordapp.com/emojis/123.png" }
  ]);
  assert.equal(unresolved.parseDebug.nameFormats.ordinal, false);
  assert.equal(resolved.parseDebug, undefined);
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

test("extracts the species after a timestamp-attached hash in PokeXperience alerts", () => {
  const parsed = parseSpawnMessage(
    "[23:53] Thursday, 31 December 2026 at 23:53669f2615 Flabébé (:yellow_circle:) :Fairy: :100: :LVL: 30 :CP: 911 ♀ :flag_us: West Rancho Dominguez :DSP: in 24 minutes @New📝 Copy,📍 Nearby,⭐️ PokeX",
    [{ alt: "669f2615", src: "https://cdn.discordapp.com/emojis/1220328005654544435.gif?size=44" }]
  );

  assert.equal(parsed.name, "Flabébé");
  assert.equal(parsed.rawLocation, "West Rancho Dominguez");
  assert.equal(parsed.stats.iv, "100%");
  assert.equal(parsed.stats.lvl, 30);
  assert.equal(parsed.stats.cp, "911");
  assert.equal(parsed.stats.dsp, "DSP: in 24 minutes");
  assert.equal(parsed.parseDebug, undefined);
});

test("extracts a species after a shorter timestamp-attached hex token", () => {
  const parsed = parseSpawnMessage(
    "[23:54] Thursday, 31 December 2026 at 23:5419f46 Rattata-Alola :Dark: :Normal: :100: :LVL: 30 :CP: 630 :male_sign: :flag_us: Belmont Cragin :DSP: in 28 minutes",
    [{ alt: "19f46", src: "https://cdn.discordapp.com/emojis/123456789.png" }]
  );

  assert.equal(parsed.name, "Rattata-Alola");
  assert.equal(parsed.rawLocation, "Belmont Cragin");
  assert.equal(parsed.stats.lvl, 30);
  assert.equal(parsed.stats.cp, "630");
  assert.equal(parsed.parseDebug, undefined);
});

test("extracts a species after an ordinal attached to a PokeXperience timestamp", () => {
  const parsed = parseSpawnMessage(
    "[23:57] Thursday, 31 December 2026 at 23:574_ Charmander :Fire: :100: :LVL: 9 :CP: 250 ♀ :flag_us: Flower Hill :DSP: in 13 minutes :sunny:"
  );

  assert.equal(parsed.name, "Charmander");
  assert.equal(parsed.rawLocation, "Flower Hill");
  assert.equal(parsed.stats.lvl, 9);
  assert.equal(parsed.stats.cp, "250");
  assert.equal(parsed.parseDebug, undefined);
});

test("extracts a gender-tagged Catch 'Em All species and CP2 value", () => {
  const parsed = parseSpawnMessage(
    "[00:14] Friday, 1 January 2027 at 00:14shelmet_normal shiny Shelmet male :100_2: hidden (:dsp: 20:01) :perfect: :IV: 100.0 :CP2: 548 :LVL: 23 :MS: Infestation / Bug Buzz :earth1: near Sunnyvale, United States :flag_us::CatchEmAll: https://www.catch-em-all.org/donate"
  );

  assert.equal(parsed.name, "Shelmet");
  assert.equal(parsed.rawLocation, "near Sunnyvale, United States");
  assert.equal(parsed.stats.cp, "548");
  assert.equal(parsed.stats.lvl, 23);
  assert.equal(parsed.parseDebug, undefined);
});

test("preserves parenthetical regional forms in gender-tagged Catch 'Em All names", () => {
  const parsed = parseSpawnMessage(
    "[00:20] Friday, 1 January 2027 at 00:20shellos_west_sea shiny Shellos (West Sea) male :100_2: hidden (:dsp: 20:04) :perfect: :IV: 100.0 :CP2: 256 :LVL: 8 :MS: Mud Slap / Mud Bomb :earth1: San Antonio, United States :flag_us::CatchEmAll:"
  );

  assert.equal(parsed.name, "Shellos (West Sea)");
  assert.equal(parsed.stats.cp, "256");
  assert.equal(parsed.stats.lvl, 8);
  assert.equal(parsed.parseDebug, undefined);
});

test("extracts genderless Catch 'Em All species names", () => {
  const parsed = parseSpawnMessage(
    "[09:59] Friday, 1 January 2027 at 09:59azelf_normal shiny Azelf genderless :100_2: windy_boosted (Boosted) (:dsp: 20:04) :perfect: :IV: 100.0 :CP2: 723 :LVL: 8 :MS: Confusion / Swift :earth1: Pharr, United States :flag_us::CatchEmAll:",
    [{ alt: "azelf_normal", src: "https://cdn.discordapp.com/emojis/123.png?size=44" }]
  );

  assert.equal(parsed.name, "Azelf");
  assert.equal(parsed.rawLocation, "Pharr, United States");
  assert.equal(parsed.stats.cp, "723");
  assert.equal(parsed.stats.lvl, 8);
  assert.equal(parsed.iconUrl, "https://cdn.discordapp.com/emojis/123.png?size=44");
  assert.equal(parsed.parseDebug, undefined);
});

test("extracts regional Catch 'Em All names after a colon-wrapped species emoji", () => {
  const parsed = parseSpawnMessage(
    "[10:19] Friday, 1 January 2027 at 10:19:meowth_alola: Meowth Alolan :male::iv: 100.00 (15/15/15) :cp: 683 :lvl: 30 :size: M :dsp: in 7 minutes (0h 6m 34s)\nScratch :Normal: Foul Play :Dark:\nHoward, United States :flag_us:By Catch'emAll-#02🔍 Reveal Coords,ceasmallSupport Us",
    [{ alt: ":meowth_alola:", src: "https://cdn.discordapp.com/emojis/1214584802741588008.png?size=44" }]
  );

  assert.equal(parsed.name, "Meowth Alolan");
  assert.equal(parsed.rawLocation, "Howard, United States");
  assert.equal(parsed.stats.cp, "683");
  assert.equal(parsed.stats.lvl, 30);
  assert.equal(parsed.iconUrl, "https://cdn.discordapp.com/emojis/1214584802741588008.png?size=44");
  assert.equal(parsed.parseDebug, undefined);
});

test("prefers coordinates when a US spawn includes them", () => {
  const parsed = parseSpawnMessage("🇺🇸 38.6270, -90.1994 :500: #463 Doduo");

  assert.deepEqual(parsed.rawCoords, { lat: 38.627, lon: -90.1994 });
  assert.equal(parsed.rawLocation, null);
});
