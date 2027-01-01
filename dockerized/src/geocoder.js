const fs = require("fs");
const path = require("path");
const { parse } = require("csv-parse/sync");
const { DATA_DIR, getConfig, getPhotonCache, setPhotonCacheEntry } = require("./storage");

const localCityIndex = new Map();
const photonQueue = [];
let processingQueue = false;

function haversineKm(lat1, lon1, lat2, lon2) {
  const earthRadiusKm = 6371;
  const latitudeDelta = ((lat2 - lat1) * Math.PI) / 180;
  const longitudeDelta = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(latitudeDelta / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(longitudeDelta / 2) ** 2;
  return Math.round(
    earthRadiusKm * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))
  );
}

function loadLocalCities() {
  const csvPath = path.join(DATA_DIR, "uscities.csv");
  localCityIndex.clear();
  if (!fs.existsSync(csvPath)) {
    console.warn("[Geocoder] uscities.csv not found in data directory; using Photon fallback.");
    return 0;
  }

  const rows = parse(fs.readFileSync(csvPath, "utf8"), {
    columns: true,
    skip_empty_lines: true,
    bom: true
  });
  for (const row of rows) {
    const entry = {
      lat: Number.parseFloat(row.lat),
      lon: Number.parseFloat(row.lng),
      state: row.state_name || "",
      stateId: (row.state_id || "").toUpperCase()
    };
    if (!Number.isFinite(entry.lat) || !Number.isFinite(entry.lon)) continue;

    const keys = new Set([
      (row.city || "").trim().toLowerCase(),
      (row.city_ascii || "").trim().toLowerCase()
    ]);
    for (const key of keys) {
      if (!key) continue;
      if (!localCityIndex.has(key)) localCityIndex.set(key, []);
      localCityIndex.get(key).push(entry);
    }
  }
  console.log(`[Geocoder] Loaded ${rows.length} US cities (${localCityIndex.size} unique names).`);
  return rows.length;
}

function lookupLocal(rawLocation) {
  const cleaned = rawLocation.replace(/,\s*(United States|USA|US)$/i, "").trim();
  const parts = cleaned.split(",").map((part) => part.trim());
  const matches = localCityIndex.get(parts[0].toLowerCase());
  if (!matches || matches.length === 0) return null;

  const stateHint = parts[1] ? parts[1].toLowerCase() : null;
  if (stateHint) {
    const filtered = matches.filter(
      (match) =>
        match.state.toLowerCase() === stateHint || match.stateId.toLowerCase() === stateHint
    );
    if (filtered.length > 0) {
      return { candidates: filtered, ambiguous: false, source: "local_csv" };
    }
  }
  const distinctStates = new Set(matches.map((match) => match.state).filter(Boolean));
  return {
    candidates: matches,
    ambiguous: distinctStates.size > 1,
    source: "local_csv"
  };
}

function fetchPhoton(locationQuery) {
  return new Promise((resolve) => {
    photonQueue.push({ locationQuery, resolve });
    void processPhotonQueue();
  });
}

async function processPhotonQueue() {
  if (processingQueue) return;
  processingQueue = true;

  while (photonQueue.length > 0) {
    const { locationQuery, resolve } = photonQueue.shift();
    try {
      const cache = getPhotonCache();
      if (Object.prototype.hasOwnProperty.call(cache, locationQuery)) {
        resolve(cache[locationQuery]);
        continue;
      }

      const config = getConfig();
      const url = new URL("https://photon.komoot.io/api/");
      url.searchParams.set("q", locationQuery);
      url.searchParams.set("limit", "5");
      url.searchParams.set("osm_tag", "place");
      if (Number.isFinite(config.homeLat)) url.searchParams.set("lat", String(config.homeLat));
      if (Number.isFinite(config.homeLon)) url.searchParams.set("lon", String(config.homeLon));

      const response = await fetch(url, { signal: AbortSignal.timeout(15000) });
      if (!response.ok) {
        console.warn(`[Geocoder] Photon returned HTTP ${response.status} for ${locationQuery}.`);
        resolve(null);
      } else {
        const data = await response.json();
        const features = Array.isArray(data.features) ? data.features : [];
        const usFeatures = features.filter(
          (feature) => feature.properties && feature.properties.countrycode === "US"
        );
        const pool = usFeatures.length > 0 ? usFeatures : features;
        const candidates = pool
          .filter(
            (feature) =>
              feature.geometry &&
              Array.isArray(feature.geometry.coordinates) &&
              Number.isFinite(feature.geometry.coordinates[0]) &&
              Number.isFinite(feature.geometry.coordinates[1])
          )
          .map((feature) => ({
            lat: feature.geometry.coordinates[1],
            lon: feature.geometry.coordinates[0],
            state: (feature.properties && feature.properties.state) || ""
          }));

        if (candidates.length === 0) {
          setPhotonCacheEntry(locationQuery, null);
          resolve(null);
        } else {
          const states = new Set(candidates.map((candidate) => candidate.state).filter(Boolean));
          const result = {
            candidates,
            ambiguous: states.size > 1,
            source: "photon_api"
          };
          setPhotonCacheEntry(locationQuery, result);
          resolve(result);
        }
      }
    } catch (error) {
      console.error(`[Geocoder] Photon lookup failed for ${locationQuery}:`, error.message);
      resolve(null);
    }

    if (photonQueue.length > 0) {
      await new Promise((done) => setTimeout(done, 1500));
    }
  }
  processingQueue = false;
}

async function resolveLocation(rawLocation) {
  if (typeof rawLocation !== "string" || !rawLocation.trim()) return null;
  const localResult = lookupLocal(rawLocation);
  if (localResult) return localResult;

  const fullQuery = /United States/i.test(rawLocation)
    ? rawLocation.trim()
    : `${rawLocation.trim()}, United States`;
  const cache = getPhotonCache();
  if (Object.prototype.hasOwnProperty.call(cache, fullQuery)) {
    const cached = cache[fullQuery];
    return cached ? { ...cached, source: "photon_cache" } : null;
  }
  return fetchPhoton(fullQuery);
}

module.exports = { loadLocalCities, resolveLocation, haversineKm };
