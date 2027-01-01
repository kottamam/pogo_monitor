const POKEBALL_FALLBACK_ICON =
  "https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/items/poke-ball.png";
const US_FLAG_PATTERN = /(?:\uD83C\uDDFA\uD83C\uDDF8|:flag_us:)/giu;

function extractLocation(text) {
  const flags = text.matchAll(US_FLAG_PATTERN);
  for (const flag of flags) {
    const remaining = text.slice(flag.index + flag[0].length);
    const locationMatch = remaining.match(
      /^\s*(?:[-|•]\s*)?([\p{L}][\p{L}\p{M}\d .,'’()-]*?)(?=\s*(?:at\s+\d{1,2}:\d{2}|:|\b(?:Seen|IV|CP|LVL|SIZE|DSP)\b|#\d|\n|$))/iu
    );
    if (
      locationMatch &&
      !/^(?:by\s+)?catch['’]?emall\b/i.test(locationMatch[1].trim())
    ) {
      return locationMatch[1].trim();
    }
  }

  const countryMatch = text.match(
    /([\p{L}][\p{L}\p{M}\d .,'’()-]*,\s*(?:United States|USA|US)\b)/iu
  );
  return countryMatch ? countryMatch[1].trim() : null;
}

function extractSpawnStats(text) {
  const stats = {};
  const ivMatch = text.match(/(?::iv:|\bIV)\s*([\d.]+(?:\s*\(\d+\/\d+\/\d+\))?)/i);
  if (ivMatch) stats.iv = ivMatch[1].trim();
  else if (/(?::100:)/.test(text)) stats.iv = "100%";

  const cpMatch = text.match(/(?::cp:|\bCP)\s*(\d+)/i);
  if (cpMatch) stats.cp = cpMatch[1];

  const levelMatch = text.match(/(?::lvl:|\bLVL)\s*([\d.]+)/i);
  if (levelMatch) stats.lvl = Number.parseFloat(levelMatch[1]);

  const sizeMatch =
    text.match(/(?::size:|\bSIZE)\s*(XXS|XS|S|M|L|XL|XXL)\b/i) ||
    text.match(/(?:@|:)(H?XXS|H?XS|H?XL|H?XXL)(?::|\b)/i);
  if (sizeMatch) stats.size = sizeMatch[1].toUpperCase();

  const dspMatch = text.match(
    /(?::dsp:|\bDSP)\s*((?:in\s+)?\d+\s+(?:seconds?|minutes?|hours?)(?:\s+ago)?)/i
  );
  const seenMatch = text.match(/\bSeen\s+(\d+\s+(?:seconds?|minutes?|hours?)\s+ago)/i);
  if (dspMatch) stats.dsp = `DSP: ${dspMatch[1].trim()}`;
  else if (seenMatch) stats.dsp = `Seen: ${seenMatch[1].trim()}`;

  return stats;
}

function parseSpawnMessage(text, emojiUrls = []) {
  const isUS =
    text.includes(":flag_us:") ||
    text.includes("United States") ||
    text.includes("\uD83C\uDDFA\uD83C\uDDF8");
  if (!isUS) return null;

  let name = "100% IV Pokemon";
  let dexNum = null;
  const pokeXperienceMatch = text.match(
    /at\s+\d{1,2}:\d{2}(\d{1,4})\s+([^:\n]+?)(?=\s*:)/i
  );
  const catchEmAllMatch = text.match(
    /:(\d{1,4}):\s+([^:\n?#][^:\n?]*?)(?=\s*(?::|\?|\n|$))/i
  );
  const pokemonMatch = pokeXperienceMatch || catchEmAllMatch;
  if (pokemonMatch) {
    dexNum = Number.parseInt(pokemonMatch[1], 10);
    name = pokemonMatch[2].trim();
  }

  const pokemonEmoji = emojiUrls.find((emoji) => /^:\d{1,4}:$/.test((emoji.alt || "").trim()));
  let iconUrl = null;
  if (pokemonEmoji && pokemonEmoji.src) {
    iconUrl = pokemonEmoji.src.split("?")[0].replace(/\.(webp|gif)$/i, ".png");
  }
  if (!iconUrl && dexNum && dexNum >= 1 && dexNum <= 1025) {
    iconUrl = `https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/other/official-artwork/${dexNum}.png`;
  }
  if (!iconUrl) iconUrl = POKEBALL_FALLBACK_ICON;

  const coordinateMatch = text.match(/(-?\d{1,2}\.\d{3,}),\s*(-?\d{1,3}\.\d{3,})/);
  let rawCoords = null;
  let rawLocation = null;
  if (coordinateMatch) {
    rawCoords = {
      lat: Number.parseFloat(coordinateMatch[1]),
      lon: Number.parseFloat(coordinateMatch[2])
    };
  } else {
    rawLocation = extractLocation(text);
  }
  if (!rawCoords && !rawLocation) return null;
  if (
    rawCoords &&
    (rawCoords.lat < -90 || rawCoords.lat > 90 || rawCoords.lon < -180 || rawCoords.lon > 180)
  ) {
    return null;
  }

  return {
    name,
    dexNum,
    iconUrl,
    stats: extractSpawnStats(text),
    rawCoords,
    rawLocation
  };
}

module.exports = { parseSpawnMessage, POKEBALL_FALLBACK_ICON };
