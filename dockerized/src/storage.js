const fs = require("fs");
const path = require("path");

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, "..", "data");
const CONFIG_PATH = path.join(DATA_DIR, "config.json");
const PHOTON_CACHE_PATH = path.join(DATA_DIR, "photon-cache.json");

const DEFAULT_CONFIG = {
  homeLat: null,
  homeLon: null,
  maxKm: 200,
  channels: [],
  notifications: {
    channel: "default",
    ntfyTopic: "",
    webhookUrl: "",
    dryRun: false
  },
  filters: {
    locationMode: "all",
    minLevel: 0,
    alwaysAlertSizes: ["XXL", "XXS", "HXXL", "HXXS"],
    dedupEnabled: true,
    dedupMinutes: 15
  },
  quietHours: {
    enabled: false,
    start: "23:00",
    end: "07:00",
    mode: "silent",
    wishlistBypasses: true
  },
  lists: {
    caughtHundos: [],
    wishlist: ["frigibax", "dreepy", "larvesta", "beldum"],
    ignoredCities: ["arnold"]
  }
};

let config = null;
let photonCache = {};
const spawnHistory = [];

function ensureDataDir() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function deepMerge(base, override) {
  const out = { ...base };
  if (!isPlainObject(override)) return out;

  for (const [key, value] of Object.entries(override)) {
    if (key === "__proto__" || key === "constructor" || key === "prototype") continue;
    if (isPlainObject(value)) {
      out[key] = deepMerge(isPlainObject(base[key]) ? base[key] : {}, value);
    } else {
      out[key] = value;
    }
  }
  return out;
}

function validateConfig(value) {
  if (!isPlainObject(value)) throw new TypeError("Config must be a JSON object");

  const merged = deepMerge(DEFAULT_CONFIG, value);
  const validCoordinate = (coordinate, min, max) =>
    coordinate === null || (Number.isFinite(coordinate) && coordinate >= min && coordinate <= max);

  if (!validCoordinate(merged.homeLat, -90, 90) || !validCoordinate(merged.homeLon, -180, 180)) {
    throw new TypeError("Home latitude and longitude must be valid coordinates or null");
  }
  if (!Number.isFinite(merged.maxKm) || merged.maxKm < 0) {
    throw new TypeError("maxKm must be a non-negative number");
  }
  if (!Array.isArray(merged.channels)) throw new TypeError("channels must be an array");
  const channelIds = new Set();
  for (const channel of merged.channels) {
    if (!isPlainObject(channel) || typeof channel.id !== "string" || !channel.id.trim()) {
      throw new TypeError("Each channel must have a non-empty id");
    }
    if (channelIds.has(channel.id)) throw new TypeError("Channel ids must be unique");
    channelIds.add(channel.id);
    if (typeof channel.name !== "string" || typeof channel.enabled !== "boolean") {
      throw new TypeError("Each channel must have a name and enabled flag");
    }
    let url;
    try {
      url = new URL(channel.url);
    } catch {
      throw new TypeError("Each channel must have a valid Discord channel URL");
    }
    if (
      url.protocol !== "https:" ||
      url.hostname !== "discord.com" ||
      !/^\/channels\/\d+\/\d+\/?$/.test(url.pathname)
    ) {
      throw new TypeError("Each channel must use an https://discord.com/channels/... URL");
    }
  }
  if (!["default", "ntfy", "discord"].includes(merged.notifications.channel)) {
    throw new TypeError("notifications.channel must be default, ntfy, or discord");
  }
  if (!["all", "verified"].includes(merged.filters.locationMode)) {
    throw new TypeError("filters.locationMode must be all or verified");
  }
  if (!["silent", "log_only", "drop"].includes(merged.quietHours.mode)) {
    throw new TypeError("quietHours.mode must be silent, log_only, or drop");
  }
  for (const key of ["caughtHundos", "wishlist", "ignoredCities"]) {
    if (!Array.isArray(merged.lists[key]) || !merged.lists[key].every((item) => typeof item === "string")) {
      throw new TypeError(`lists.${key} must be an array of strings`);
    }
  }
  return merged;
}

function writeJsonAtomically(filePath, value) {
  ensureDataDir();
  const temporaryPath = `${filePath}.${process.pid}.tmp`;
  try {
    fs.writeFileSync(temporaryPath, JSON.stringify(value, null, 2), { encoding: "utf8", mode: 0o600 });
    fs.renameSync(temporaryPath, filePath);
  } catch (error) {
    try {
      fs.rmSync(temporaryPath, { force: true });
    } catch (cleanupError) {
      console.error("[Storage] Failed to remove temporary file:", cleanupError.message);
    }
    throw error;
  }
}

function loadConfig() {
  ensureDataDir();
  if (!fs.existsSync(CONFIG_PATH)) return saveConfig(DEFAULT_CONFIG);

  const raw = JSON.parse(fs.readFileSync(CONFIG_PATH, "utf8"));
  config = validateConfig(raw);
  return config;
}

function getConfig() {
  return config || loadConfig();
}

function saveConfig(newConfig) {
  config = validateConfig(newConfig);
  writeJsonAtomically(CONFIG_PATH, config);
  return config;
}

function loadPhotonCache() {
  ensureDataDir();
  if (!fs.existsSync(PHOTON_CACHE_PATH)) {
    photonCache = {};
    writeJsonAtomically(PHOTON_CACHE_PATH, photonCache);
    return photonCache;
  }

  const raw = JSON.parse(fs.readFileSync(PHOTON_CACHE_PATH, "utf8"));
  if (!isPlainObject(raw)) throw new TypeError("Photon cache must contain a JSON object");
  photonCache = raw;
  return photonCache;
}

function getPhotonCache() {
  return photonCache;
}

function setPhotonCacheEntry(key, value) {
  photonCache[key] = value;
  writeJsonAtomically(PHOTON_CACHE_PATH, photonCache);
}

function addSpawnHistory(entry) {
  spawnHistory.unshift({ ...entry, timestamp: new Date().toISOString() });
  if (spawnHistory.length > 100) spawnHistory.pop();
}

function getSpawnHistory() {
  return spawnHistory;
}

module.exports = {
  DATA_DIR,
  loadConfig,
  getConfig,
  saveConfig,
  loadPhotonCache,
  getPhotonCache,
  setPhotonCacheEntry,
  addSpawnHistory,
  getSpawnHistory
};
