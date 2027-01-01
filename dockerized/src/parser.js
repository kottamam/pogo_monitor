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

  const cpMatch = text.match(/(?::cp2:|:cp:|\bCP)\s*(\d+)/i);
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

function parseSpawnMessage(text, emojiUrls = [], { assumeUS = false } = {}) {
  const compactSpawnMatch = text.match(
    /^\s*([\p{L}][\p{L}\p{M} .’'-]*?)\s+(\d{1,2})\s+(\d{1,4})\s+([\p{L}\p{M} .,'’()-]+?)\s+in\s+(\d+)\s+(seconds?|minutes?|hours?)(?=\s|$)/iu
  );
  const isUS =
    text.includes(":flag_us:") ||
    text.includes("United States") ||
    text.includes("\uD83C\uDDFA\uD83C\uDDF8") ||
    (assumeUS && compactSpawnMatch !== null);
  if (!isUS) return null;

  let name = "100% IV Pokemon";
  let dexNum = null;
  const pokeXperienceMatch = text.match(
    /at\s+\d{1,2}:\d{2}(\d{1,4})\s+([^:\n]+?)(?=\s*:)/i
  );
  const timestampHashMatch = text.match(
    /\bat\s+\d{1,2}:\d{2}([0-9a-f]{5,8})\s+([\p{L}][\p{L}\p{M} .’♀♂'-]*?)(?=\s*(?:\(|:|\b(?:IV|CP|LVL|SIZE|DSP)\b|\n|$))/iu
  );
  const timestampOrdinalMatch = text.match(
    /\bat\s+\d{1,2}:\d{2}(\d{1,2})_\s+([\p{L}][\p{L}\p{M} .'’♀♂-]*?)(?=\s*(?::|\b(?:IV|CP|LVL|SIZE|DSP)\b|\n|$))/iu
  );
  const genderTaggedNameMatch = text.match(
    /\b([\p{Lu}][\p{L}\p{M}.'’ ()-]*?)\s+(?:male|female|genderless)\b/u
  );
  const emojiTaggedNameMatch = text.match(
    /:[a-z0-9_]+:\s+([\p{L}][\p{L}\p{M} .'’()♀♂-]*?)(?=\s*(?::(?:male|female|genderless|iv|cp\d*|lvl|size|dsp):|\b(?:male|female|genderless)\b|\n|$))/iu
  );
  const numberedSpawnMatch = text.match(
    /(?:^|\s)\d+_\s+([\p{L}][\p{L}\p{M} .'’♀♂-]*?)(?=\s*(?::|\b(?:IV|CP|LVL|SIZE|DSP)\b|\n|$))/iu
  );
  const dexNumberMatch = text.match(
    /(?:^|\s)#(\d{1,4})\s+([^:\n]+?)(?=\s*(?::|\b(?:CP|LVL|IV|SIZE|DSP)\b|\n|$))/im
  );
  const catchEmAllMatch = text.match(
    /:(\d{1,4}):\s+([^:\n?#][^:\n?]*?)(?=\s*(?::|\?|\n|$))/i
  );
  const nameFormats = {
    pokeXperience: Boolean(pokeXperienceMatch),
    timestampHash: Boolean(timestampHashMatch),
    timestampOrdinal: Boolean(timestampOrdinalMatch),
    genderTaggedName: Boolean(genderTaggedNameMatch),
    emojiTaggedName: Boolean(emojiTaggedNameMatch),
    ordinal: Boolean(numberedSpawnMatch),
    pokedexNumber: Boolean(dexNumberMatch),
    catchEmAll: Boolean(catchEmAllMatch),
    compact: Boolean(compactSpawnMatch)
  };
  if (timestampHashMatch) {
    name = timestampHashMatch[2].trim();
  } else if (timestampOrdinalMatch) {
    name = timestampOrdinalMatch[2].trim();
  } else if (pokeXperienceMatch) {
    dexNum = Number.parseInt(pokeXperienceMatch[1], 10);
    name = pokeXperienceMatch[2].trim();
  } else if (compactSpawnMatch) {
    name = compactSpawnMatch[1].trim();
  } else if (numberedSpawnMatch) {
    name = numberedSpawnMatch[1].trim();
  } else if (genderTaggedNameMatch) {
    name = genderTaggedNameMatch[1].trim();
  } else if (emojiTaggedNameMatch) {
    name = emojiTaggedNameMatch[1].trim();
  } else {
    const pokemonMatch = catchEmAllMatch || dexNumberMatch;
    if (pokemonMatch) {
      dexNum = Number.parseInt(pokemonMatch[1], 10);
      name = pokemonMatch[2].trim();
    }
  }

  const normalizePokemonLabel = (label) =>
    label
      .normalize("NFD")
      .replace(/\p{M}/gu, "")
      .toLowerCase()
      .replace(/[^a-z0-9]/g, "");
  const normalizedName = normalizePokemonLabel(name);
  const namedPokemonEmoji = emojiUrls.find((emoji) => {
    const alt = typeof emoji.alt === "string" ? emoji.alt.trim() : "";
    const normalizedAlt = normalizePokemonLabel(alt.replace(/^:|:$/g, "").replace(/_(?:normal|shiny)$/i, ""));
    return normalizedAlt === normalizedName;
  });
  const numberedPokemonEmoji = emojiUrls.find((emoji) => /^:\d{1,4}:$/.test((emoji.alt || "").trim()));
  let iconUrl = null;
  if (namedPokemonEmoji && namedPokemonEmoji.src) {
    iconUrl = namedPokemonEmoji.src;
  } else if (dexNum && dexNum >= 1 && dexNum <= 1025) {
    iconUrl = `https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/other/official-artwork/${dexNum}.png`;
  } else if (numberedPokemonEmoji && numberedPokemonEmoji.src) {
    iconUrl = numberedPokemonEmoji.src.split("?")[0].replace(/\.(webp|gif)$/i, ".png");
  } else if (emojiUrls[0] && emojiUrls[0].src) {
    iconUrl = emojiUrls[0].src;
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
    rawLocation = extractLocation(text) || (compactSpawnMatch && compactSpawnMatch[4].trim());
  }
  if (!rawCoords && !rawLocation) return null;
  if (
    rawCoords &&
    (rawCoords.lat < -90 || rawCoords.lat > 90 || rawCoords.lon < -180 || rawCoords.lon > 180)
  ) {
    return null;
  }

  const stats = extractSpawnStats(text);
  if (compactSpawnMatch) {
    stats.lvl ??= Number.parseInt(compactSpawnMatch[2], 10);
    stats.cp ??= compactSpawnMatch[3];
    stats.dsp ??= `DSP: in ${compactSpawnMatch[5]} ${compactSpawnMatch[6]}`;
  }

  const parseDebug =
    name === "100% IV Pokemon"
      ? {
          rawMessage: text.slice(0, 4000),
          rawMessageTruncated: text.length > 4000,
          emojiAltLabels: emojiUrls
            .map((emoji) => (typeof emoji.alt === "string" ? emoji.alt.trim() : ""))
            .filter(Boolean)
            .slice(0, 30),
          emojiAssets: emojiUrls
            .slice(0, 30)
            .map((emoji) => ({
              alt: typeof emoji.alt === "string" ? emoji.alt.trim().slice(0, 200) : "",
              src: typeof emoji.src === "string" ? emoji.src.slice(0, 500) : ""
            })),
          nameFormats
        }
      : undefined;

  return {
    name,
    dexNum,
    iconUrl,
    stats,
    rawCoords,
    rawLocation,
    parseDebug
  };
}

module.exports = { parseSpawnMessage, POKEBALL_FALLBACK_ICON };
