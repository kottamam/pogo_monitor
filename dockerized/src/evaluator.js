const { getConfig, addSpawnHistory } = require("./storage");
const { resolveLocation, haversineKm } = require("./geocoder");
const { sendAlert } = require("./notifier");

const dedupCache = new Map();

function isQuietHoursNow(quietHours) {
  if (!quietHours || !quietHours.enabled) return false;
  const now = new Date();
  const currentMinutes = now.getHours() * 60 + now.getMinutes();
  const [startHour, startMinute] = (quietHours.start || "23:00").split(":").map(Number);
  const [endHour, endMinute] = (quietHours.end || "07:00").split(":").map(Number);
  const start = startHour * 60 + startMinute;
  const end = endHour * 60 + endMinute;
  return start <= end
    ? currentMinutes >= start && currentMinutes < end
    : currentMinutes >= start || currentMinutes < end;
}

function recordSkipped(baseRecord, status, reason) {
  addSpawnHistory({ ...baseRecord, status, reason });
}

async function evaluateSpawn(parsed, channelMeta) {
  const config = getConfig();
  const stats = parsed.stats || {};
  const nameLower = parsed.name.toLowerCase();
  const caught = new Set(config.lists.caughtHundos.map((name) => name.toLowerCase()));
  const wishlist = new Set(config.lists.wishlist.map((name) => name.toLowerCase()));
  const ignoredCities = new Set(config.lists.ignoredCities.map((city) => city.toLowerCase()));
  const baseRecord = {
    pokemon: parsed.name,
    iconUrl: parsed.iconUrl,
    stats,
    channelName: channelMeta.name,
    location:
      parsed.rawLocation ||
      (parsed.rawCoords ? `${parsed.rawCoords.lat}, ${parsed.rawCoords.lon}` : "Unknown"),
    ...(parsed.parseDebug ? { parseDebug: parsed.parseDebug } : {})
  };

  if (caught.has(nameLower)) {
    recordSkipped(baseRecord, "Skipped", "Caught hundo");
    return;
  }
  if (!Number.isFinite(config.homeLat) || !Number.isFinite(config.homeLon)) {
    recordSkipped(baseRecord, "Skipped", "Home location not configured");
    return;
  }

  let candidates;
  let ambiguous = false;
  let geoSource = "raw_coords";
  if (parsed.rawCoords) {
    candidates = [parsed.rawCoords];
  } else {
    const geocoded = await resolveLocation(parsed.rawLocation);
    if (!geocoded || !geocoded.candidates || geocoded.candidates.length === 0) {
      recordSkipped(baseRecord, "Skipped", "Geocode failed");
      return;
    }
    candidates = geocoded.candidates;
    ambiguous = geocoded.ambiguous;
    geoSource = geocoded.source;
  }

  let closest = null;
  let minimumDistance = Infinity;
  for (const candidate of candidates) {
    const distance = haversineKm(config.homeLat, config.homeLon, candidate.lat, candidate.lon);
    if (distance < minimumDistance) {
      minimumDistance = distance;
      closest = candidate;
    }
  }
  if (!closest) {
    recordSkipped(baseRecord, "Skipped", "Geocode returned no valid coordinates");
    return;
  }

  const displayLocation = (parsed.rawLocation || `${closest.lat}, ${closest.lon}`)
    .replace(/,\s*United States$/i, "")
    .trim();
  const baseCity = displayLocation.split(",")[0].trim().toLowerCase();
  const record = {
    ...baseRecord,
    distanceKm: minimumDistance,
    ambiguous,
    geoSource,
    location:
      ambiguous && closest.state
        ? `${displayLocation} (matched ${closest.state})`
        : displayLocation
  };

  if (minimumDistance > config.maxKm) {
    recordSkipped(record, "Skipped", `Too far (${minimumDistance} km)`);
    return;
  }
  if (ambiguous && (ignoredCities.has(displayLocation.toLowerCase()) || ignoredCities.has(baseCity))) {
    recordSkipped(record, "Skipped", "Ignored ambiguous city");
    return;
  }
  if (ambiguous && config.filters.locationMode === "verified") {
    recordSkipped(record, "Skipped", "Verified-only filter");
    return;
  }

  const isWishlist = wishlist.has(nameLower);
  const alertSizes = new Set(config.filters.alwaysAlertSizes.map((size) => size.toUpperCase()));
  const isShowcaseSize = stats.size && alertSizes.has(stats.size.toUpperCase());
  if (
    !isWishlist &&
    !isShowcaseSize &&
    config.filters.minLevel > 0 &&
    typeof stats.lvl === "number" &&
    stats.lvl < config.filters.minLevel
  ) {
    recordSkipped(record, "Skipped", `Level ${stats.lvl} < ${config.filters.minLevel}`);
    return;
  }

  const quiet = isQuietHoursNow(config.quietHours);
  let priority = isWishlist ? 5 : 4;
  if (quiet && !(isWishlist && config.quietHours.wishlistBypasses)) {
    if (config.quietHours.mode === "drop" || config.quietHours.mode === "log_only") {
      recordSkipped(record, "Quiet Hours", `Suppressed (${config.quietHours.mode})`);
      return;
    }
    priority = 1;
  }

  const dedupKey = `${nameLower}|${baseCity}|${stats.cp || "any"}|${stats.lvl || "any"}`;
  const now = Date.now();
  for (const [key, entry] of dedupCache) {
    if (entry.expiresAt <= now) dedupCache.delete(key);
  }
  let verifiedUpgrade = false;
  if (config.filters.dedupEnabled) {
    const previous = dedupCache.get(dedupKey);
    if (previous) {
      if (previous.ambiguous && !ambiguous) {
        verifiedUpgrade = true;
      } else {
        recordSkipped(record, "Deduped", `Already alerted via ${previous.sourceLabel}`);
        return;
      }
    }
    const ttlMs = config.filters.dedupMinutes * 60 * 1000;
    dedupCache.set(dedupKey, {
      expiresAt: now + ttlMs,
      ambiguous,
      sourceLabel: channelMeta.name
    });
  }

  const prefix = isWishlist ? "[VIP] " : ambiguous ? "[AMBIGUOUS] " : "[VERIFIED] ";
  const upgradeTag = verifiedUpgrade ? " (Verified Update)" : "";
  const title = `${prefix}${parsed.name} (${minimumDistance} km)${upgradeTag}`;
  const statLine = [
    stats.iv ? `IV ${stats.iv}` : null,
    stats.cp ? `CP ${stats.cp}` : null,
    stats.lvl !== undefined ? `LVL ${stats.lvl}` : null,
    stats.size ? `Size ${stats.size}` : null
  ]
    .filter(Boolean)
    .join(" | ");
  const lines = [];
  if (statLine) lines.push(statLine);
  if (stats.dsp) lines.push(stats.dsp);
  lines.push(`Location: ${record.location} (${minimumDistance} km)`);
  lines.push(`Status: ${ambiguous ? "Ambiguous city name (multiple states)" : "Verified location"} [${geoSource}]`);
  lines.push(`Source: ${channelMeta.name}`);

  const delivery = await sendAlert({
    title,
    body: lines.join("\n"),
    iconUrl: parsed.iconUrl,
    ambiguous,
    priority
  });
  addSpawnHistory({
    ...record,
    status: delivery === "ntfy_ok" || delivery === "discord_ok" || delivery === "dry_run"
      ? "Alerted"
      : "Notification Failed",
    reason: `${delivery} (P${priority}${isWishlist ? " VIP" : ""})`
  });
}

module.exports = { evaluateSpawn };
