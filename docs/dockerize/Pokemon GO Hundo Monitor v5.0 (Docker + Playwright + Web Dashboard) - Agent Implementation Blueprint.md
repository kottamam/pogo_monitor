# **Pokemon GO Hundo Monitor v5.0 (Docker \+ Playwright \+ Web Dashboard) \- Agent Implementation Blueprint**

**Target Runtime:** Docker (Node.js \+ Playwright Chromium) \| **Dashboard:** Express \+ Vanilla JS (Port 3000\) \| **Handoff Format:** Ready for Autonomous AI Coding Agent

## **1\. Copy-Paste Instruction Prompt for the Implementing AI Agent**

Feed the prompt block below along with Sections 2 through 7 of this document directly to your implementing AI agent.

ROLE: You are an expert Node.js, Playwright, and Docker software engineer.  
TASK: Build the complete "Pokemon GO Hundo Monitor v5.0" background service and Admin Web Dashboard strictly following the blueprint below.

STRICT IMPLEMENTATION RULES:  
1\. Do NOT invent new frameworks (no React, TypeScript, Vite, or Webpack). Use plain Node.js (CommonJS or ESM consistently \- use CommonJS throughout as shown) and vanilla HTML/CSS/JS for public/index.html.  
2\. Pin Playwright to exact version "1.66.0" in package.json so it matches the Docker image "mcr.microsoft.com/playwright:v1.66.0-noble".  
3\. Preserve all JSON schemas, REST API routes, and file paths exactly as specified.  
4\. Ensure all user data (config.json, photon-cache.json, chrome-profile/) is stored inside the mounted "./data" directory so Docker restarts never lose state.  
5\. Implement dynamic channel tab syncing: adding, removing, enabling, or disabling a channel in the Web Dashboard MUST immediately open or close the corresponding Playwright tab without restarting the container.  
6\. Never hardcode real credentials (ntfy topic, Discord webhook, home coordinates) in source code; read them exclusively from ./data/config.json.  
7\. After creating all files, run "npm install", verify syntax with "node \--check" on every file in src/, and verify the Express server boots cleanly on port 3000\.

## **2\. System Architecture & Directory Structure**

This v5.0 architecture replaces open desktop Chrome tabs and Tampermonkey with a headless Playwright Chromium container managed by a Node.js backend and a local Web Admin Dashboard.

pogo-hundo-monitor/  
\|-- Dockerfile  
\|-- docker-compose.yml  
\|-- package.json  
\|-- data/                          \<-- Mounted Docker volume (persists across restarts)  
\|   \|-- chrome-profile/            \<-- Saved Discord browser login session  
\|   \|-- config.json                \<-- All settings, channels, lists, filters, quiet hours  
\|   \|-- photon-cache.json          \<-- Persistent cache for Photon API fallback lookups  
\|   \|-- uscities.csv               \<-- SimpleMaps US Cities Basic CSV (31,262 cities)  
\|-- public/  
\|   \|-- index.html                 \<-- Single-file Admin Web Dashboard (dark theme)  
\|-- src/  
    \|-- index.js                   \<-- Main entry point (starts Geocoder, Monitor, Server)  
    \|-- storage.js                 \<-- Config, Photon cache, and Spawn History persistence  
    \|-- geocoder.js                \<-- 3-Layer lookup: Local CSV \-\> Cache \-\> Photon API  
    \|-- parser.js                  \<-- Dual-server regex parser \+ 3-tier icon fallback  
    \|-- evaluator.js               \<-- Dedup, Min Level, Size, Wishlist, Quiet Hours  
    \|-- notifier.js                \<-- ntfy.sh JSON API \+ Discord Webhook fallback  
    \|-- monitor.js                 \<-- Playwright headless browser \+ dynamic tab manager  
    \|-- server.js                  \<-- Express REST API \+ static dashboard host  
    \|-- login.js                   \<-- One-time headed browser script for Discord login

| Layer | Implementation | Key Behavior |
| :---- | :---- | :---- |
| **Browser Engine** | Playwright 1.66.0 \+ Chromium | Persistent context, dynamic tabs per channel, MutationObserver bridge, 30-min watchdog. |
| **Geocoding** | SimpleMaps CSV \+ Photon Fallback | 0 ms offline lookup for 31,262 US cities; neighborhoods fall back to cached Photon API (osm\_tag=place). |
| **Filtering & Dedup** | Rule Pipeline in evaluator.js | 15-min cross-channel dedup (with Verified upgrade), Caught Hundos, Ignored Cities, Min Level, Size Override, Wishlist, Quiet Hours. |
| **Notifications** | ntfy.sh \+ Discord Webhook | JSON API with Priority 1-5, 3-tier PNG icons, timestamp footer, automatic HTTP 429 failover. |
| **Admin UI** | Express \+ Single-File HTML/JS | Live channel status, add/remove/enable/disable channels, tag-chip list managers, filter/quiet-hour forms. |

## **3\. Docker & Package Configuration**

### **3.1 package.json**

{  
  "name": "pogo-hundo-monitor",  
  "version": "5.0.0",  
  "description": "Headless Playwright Discord Pokemon GO 100% IV Monitor with Web Dashboard",  
  "main": "src/index.js",  
  "scripts": {  
    "start": "node src/index.js",  
    "login": "node src/login.js"  
  },  
  "dependencies": {  
    "csv-parse": "^5.6.0",  
    "express": "^4.21.2",  
    "playwright": "1.66.0"  
  }  
}

### **3.2 Dockerfile**

FROM mcr.microsoft.com/playwright:v1.66.0-noble

WORKDIR /app

COPY package\*.json ./  
RUN npm install \--omit=dev

COPY src/ ./src/  
COPY public/ ./public/

ENV NODE\_ENV=production  
ENV DATA\_DIR=/app/data  
ENV PORT=3000

EXPOSE 3000

CMD \["node", "src/index.js"\]

### **3.3 docker-compose.yml**

Note: init: true prevents zombie Chromium processes and ipc: host prevents Chromium out-of-memory crashes caused by Docker's small default /dev/shm.

services:  
  pogo-monitor:  
    build: .  
    container\_name: pogo-hundo-monitor  
    restart: unless-stopped  
    init: true  
    ipc: host  
    ports:  
      \- "3000:3000"  
    volumes:  
      \- ./data:/app/data  
    environment:  
      \- TZ=America/Chicago  
      \- DATA\_DIR=/app/data  
      \- PORT=3000

## **4\. Data Schemas & Offline US Cities Setup**

### **4.1 Offline US Cities CSV (./data/uscities.csv)**

Download the free **SimpleMaps US Cities Basic** CSV (31,262 Census-recognized cities/towns) from [https\://simplemaps.com/data/us-cities](https://simplemaps.com/data/us-cities) and place uscities.csv inside ./data/uscities.csv. Required columns parsed by src/geocoder.js: city, city\_ascii, state\_id, state\_name, lat, lng.

### **4.2 Configuration Schema (./data/config.json)**

Auto-created on first run by src/storage.js if missing:

{  
  "homeLat": 38.8106,  
  "homeLon": \-90.6998,  
  "maxKm": 200,  
  "channels": \[  
    {  
      "id": "ch-1",  
      "name": "PokeXperience \- USA 100IV",  
      "url": "https\://discord.com/channels/SERVER\_ID/CHANNEL\_ID",  
      "enabled": true  
    }  
  \],  
  "notifications": {  
    "channel": "default",  
    "ntfyTopic": "",  
    "webhookUrl": "",  
    "dryRun": false  
  },  
  "filters": {  
    "locationMode": "all",  
    "minLevel": 0,  
    "alwaysAlertSizes": \["XXL", "XXS", "HXXL", "HXXS"\],  
    "dedupEnabled": true,  
    "dedupMinutes": 15  
  },  
  "quietHours": {  
    "enabled": false,  
    "start": "23:00",  
    "end": "07:00",  
    "mode": "silent",  
    "wishlistBypasses": true  
  },  
  "lists": {  
    "caughtHundos": \[\],  
    "wishlist": \["frigibax", "dreepy", "larvesta", "beldum"\],  
    "ignoredCities": \["arnold"\]  
  }  
}

## **5\. Complete Backend Implementation Code**

### **5.1 src/storage.js**

const fs \= require("fs");  
const path \= require("path");

const DATA\_DIR \= process.env.DATA\_DIR \|\| path.join(\_\_dirname, "..", "data");  
const CONFIG\_PATH \= path.join(DATA\_DIR, "config.json");  
const PHOTON\_CACHE\_PATH \= path.join(DATA\_DIR, "photon-cache.json");

const DEFAULT\_CONFIG \= {  
  homeLat: 38.8106,  
  homeLon: \-90.6998,  
  maxKm: 200,  
  channels: \[\],  
  notifications: {  
    channel: "default", // "default" \| "ntfy" \| "discord"  
    ntfyTopic: "",  
    webhookUrl: "",  
    dryRun: false  
  },  
  filters: {  
    locationMode: "all", // "all" \| "verified"  
    minLevel: 0,  
    alwaysAlertSizes: \["XXL", "XXS", "HXXL", "HXXS"\],  
    dedupEnabled: true,  
    dedupMinutes: 15  
  },  
  quietHours: {  
    enabled: false,  
    start: "23:00",  
    end: "07:00",  
    mode: "silent", // "silent" (ntfy priority 1\) \| "log\_only" \| "drop"  
    wishlistBypasses: true  
  },  
  lists: {  
    caughtHundos: \[\],  
    wishlist: \["frigibax", "dreepy", "larvesta", "beldum"\],  
    ignoredCities: \["arnold"\]  
  }  
};

function ensureDataDir() {  
  if (\!fs.existsSync(DATA\_DIR)) fs.mkdirSync(DATA\_DIR, { recursive: true });  
}

function deepMerge(base, override) {  
  const out \= { ...base };  
  for (const k of Object.keys(override \|\| {})) {  
    if (override\[k\] && typeof override\[k\] \=== "object" && \!Array.isArray(override\[k\])) {  
      out\[k\] \= deepMerge(base\[k\] \|\| {}, override\[k\]);  
    } else {  
      out\[k\] \= override\[k\];  
    }  
  }  
  return out;  
}

let config \= null;  
let photonCache \= {};  
const spawnHistory \= \[\]; // In-memory ring buffer of last 100 processed spawns

function loadConfig() {  
  ensureDataDir();  
  if (\!fs.existsSync(CONFIG\_PATH)) {  
    config \= JSON.parse(JSON.stringify(DEFAULT\_CONFIG));  
    saveConfig(config);  
  } else {  
    const raw \= JSON.parse(fs.readFileSync(CONFIG\_PATH, "utf8"));  
    config \= deepMerge(DEFAULT\_CONFIG, raw);  
  }  
  return config;  
}

function getConfig() {  
  return config \|\| loadConfig();  
}

function saveConfig(newConfig) {  
  ensureDataDir();  
  config \= deepMerge(DEFAULT\_CONFIG, newConfig);  
  const tmp \= CONFIG\_PATH \+ ".tmp";  
  fs.writeFileSync(tmp, JSON.stringify(config, null, 2), "utf8");  
  fs.renameSync(tmp, CONFIG\_PATH);  
  return config;  
}

function loadPhotonCache() {  
  ensureDataDir();  
  if (fs.existsSync(PHOTON\_CACHE\_PATH)) {  
    try {  
      photonCache \= JSON.parse(fs.readFileSync(PHOTON\_CACHE\_PATH, "utf8"));  
    } catch {  
      photonCache \= {};  
    }  
  }  
  return photonCache;  
}

function getPhotonCache() {  
  return photonCache;  
}

function setPhotonCacheEntry(key, value) {  
  photonCache\[key\] \= value;  
  const tmp \= PHOTON\_CACHE\_PATH \+ ".tmp";  
  fs.writeFileSync(tmp, JSON.stringify(photonCache, null, 2), "utf8");  
  fs.renameSync(tmp, PHOTON\_CACHE\_PATH);  
}

function addSpawnHistory(entry) {  
  spawnHistory.unshift({ ...entry, timestamp: new Date().toISOString() });  
  if (spawnHistory.length \> 100\) spawnHistory.pop();  
}

function getSpawnHistory() {  
  return spawnHistory;  
}

module.exports \= {  
  DATA\_DIR,  
  loadConfig,  
  getConfig,  
  saveConfig,  
  loadPhotonCache,  
  getPhotonCache,  
  setPhotonCacheEntry,  
  addSpawnHistory,  
  getSpawnHistory  
};

### **5.2 src/geocoder.js**

const fs \= require("fs");  
const path \= require("path");  
const { parse } \= require("csv-parse/sync");  
const { DATA\_DIR, getConfig, getPhotonCache, setPhotonCacheEntry } \= require("./storage");

const localCityIndex \= new Map(); // lowercase city \-\> \[{ lat, lon, state, stateId }\]  
const photonQueue \= \[\];  
let processingQueue \= false;

function haversineKm(lat1, lon1, lat2, lon2) {  
  const R \= 6371;  
  const dLat \= ((lat2 \- lat1) \* Math.PI) / 180;  
  const dLon \= ((lon2 \- lon1) \* Math.PI) / 180;  
  const a \=  
    Math.sin(dLat / 2\) \*\* 2 \+  
    Math.cos((lat1 \* Math.PI) / 180\) \*  
      Math.cos((lat2 \* Math.PI) / 180\) \*  
      Math.sin(dLon / 2\) \*\* 2;  
  return Math.round(R \* 2 \* Math.atan2(Math.sqrt(a), Math.sqrt(1 \- a)));  
}

function loadLocalCities() {  
  const csvPath \= path.join(DATA\_DIR, "uscities.csv");  
  if (\!fs.existsSync(csvPath)) {  
    console.warn("\[Geocoder\] uscities.csv not found in /data. Using Photon fallback only.");  
    return 0;  
  }  
  const content \= fs.readFileSync(csvPath, "utf8");  
  const rows \= parse(content, { columns: true, skip\_empty\_lines: true });

  for (const r of rows) {  
    const entry \= {  
      lat: parseFloat(r.lat),  
      lon: parseFloat(r.lng),  
      state: r.state\_name \|\| "",  
      stateId: (r.state\_id \|\| "").toUpperCase()  
    };  
    if (Number.isNaN(entry.lat) \|\| Number.isNaN(entry.lon)) continue;

    const keys \= new Set(\[  
      (r.city \|\| "").trim().toLowerCase(),  
      (r.city\_ascii \|\| "").trim().toLowerCase()  
    \]);  
    for (const k of keys) {  
      if (\!k) continue;  
      if (\!localCityIndex.has(k)) localCityIndex.set(k, \[\]);  
      localCityIndex.get(k).push(entry);  
    }  
  }  
  console.log(\`\[Geocoder\] Loaded $rows.lengthUScitiesintolocalmemory(${localCityIndex.size} unique names).\`);  
  return rows.length;  
}

function lookupLocal(rawLocation) {  
  const cleaned \= rawLocation.replace(/,\\s\*(United States\|USA\|US)\$/i, "").trim();  
  const parts \= cleaned.split(",").map((s) \=\> s.trim());  
  const cityKey \= parts\[0\].toLowerCase();  
  const stateHint \= parts\[1\] ? parts\[1\].toLowerCase() : null;

  const matches \= localCityIndex.get(cityKey);  
  if (\!matches \|\| matches.length \=== 0\) return null;

  if (stateHint) {  
    const filtered \= matches.filter(  
      (m) \=\> m.state.toLowerCase() \=== stateHint \|\| m.stateId.toLowerCase() \=== stateHint  
    );  
    if (filtered.length \> 0\) {  
      return { candidates: filtered, ambiguous: false, source: "local\_csv" };  
    }  
  }

  const distinctStates \= new Set(matches.map((m) \=\> m.state).filter(Boolean));  
  return { candidates: matches, ambiguous: distinctStates.size \> 1, source: "local\_csv" };  
}

function enqueuePhoton(locationQuery) {  
  return new Promise((resolve) \=\> {  
    photonQueue.push({ locationQuery, resolve });  
    processPhotonQueue();  
  });  
}

async function processPhotonQueue() {  
  if (processingQueue \|\| photonQueue.length \=== 0\) return;  
  processingQueue \= true;

  const { locationQuery, resolve } \= photonQueue.shift();  
  const cache \= getPhotonCache();  
  if (Object.prototype.hasOwnProperty.call(cache, locationQuery)) {  
    processingQueue \= false;  
    resolve(cache\[locationQuery\]);  
    setTimeout(processPhotonQueue, 20);  
    return;  
  }

  const cfg \= getConfig();  
  const url \= \`https\://photon.komoot.io/api/?q=\${encodeURIComponent(locationQuery)}\&limit=5\&lat\=$cfg.homeLat&lon=${cfg.homeLon}\&osm\_tag=place\`;

  try {  
    const res \= await fetch(url);  
    if (res.ok) {  
      const data \= await res.json();  
      if (data.features && data.features.length \> 0\) {  
        const us \= data.features.filter((f) \=\> f.properties && f.properties.countrycode \=== "US");  
        const pool \= us.length \> 0 ? us : data.features;  
        const candidates \= pool.map((f) \=\> ({  
          lat: f.geometry.coordinates\[1\],  
          lon: f.geometry.coordinates\[0\],  
          state: (f.properties && f.properties.state) \|\| ""  
        }));  
        const states \= new Set(candidates.map((c) \=\> c.state).filter(Boolean));  
        const entry \= { candidates, ambiguous: states.size \> 1, source: "photon\_api" };  
        setPhotonCacheEntry(locationQuery, entry);  
        resolve(entry);  
      } else {  
        setPhotonCacheEntry(locationQuery, null);  
        resolve(null);  
      }  
    } else {  
      resolve(null);  
    }  
  } catch (err) {  
    console.error("\[Geocoder\] Photon fetch error:", err.message);  
    resolve(null);  
  }

  setTimeout(() \=\> {  
    processingQueue \= false;  
    processPhotonQueue();  
  }, 1500);  
}

async function resolveLocation(rawLocation) {  
  // Layer 1: Local US Cities CSV  
  const localHit \= lookupLocal(rawLocation);  
  if (localHit) return localHit;

  // Layer 2: Persistent Photon Cache  
  const fullQuery \= /United States/i.test(rawLocation) ? rawLocation : \`\${rawLocation}, United States\`;  
  const cache \= getPhotonCache();  
  if (Object.prototype.hasOwnProperty.call(cache, fullQuery)) {  
    const cached \= cache\[fullQuery\];  
    return cached ? { ...cached, source: "photon\_cache" } : null;  
  }

  // Layer 3: Rate-limited Photon API Fallback  
  return enqueuePhoton(fullQuery);  
}

module.exports \= { loadLocalCities, resolveLocation, haversineKm };

### **5.3 src/parser.js**

const POKEBALL\_FALLBACK\_ICON \=  
  "https\://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/items/poke-ball.png";

function extractSpawnStats(text) {  
  const stats \= {};  
  const ivMatch \= text.match(/(?::iv:\|IV)\\s\*(\[\\d.\]+(?:\\s\*\\(\\d+\\/\\d+\\/\\d+\\))?)/i);  
  if (ivMatch) stats.iv \= ivMatch\[1\].trim();  
  else if (/(?::100:)/.test(text)) stats.iv \= "100%";

  const cpMatch \= text.match(/(?::cp:\|\\bCP)\\s\*(\\d+)/i);  
  if (cpMatch) stats.cp \= cpMatch\[1\];

  const lvlMatch \= text.match(/(?::lvl:\|\\bLVL)\\s\*(\[\\d.\]+)/i);  
  if (lvlMatch) stats.lvl \= parseFloat(lvlMatch\[1\]);

  const sizeMatch \=  
    text.match(/(?::size:\|\\bSIZE)\\s\*(XXS\|XS\|S\|M\|L\|XL\|XXL)\\b/i) \|\|  
    text.match(/(?:@\|:)(H?XXS\|H?XS\|H?XL\|H?XXL)(?::\|\\b)/i);  
  if (sizeMatch) stats.size \= sizeMatch\[1\].toUpperCase();

  const dspMatch \= text.match(  
    /(?::dsp:\|\\bDSP)\\s\*((?:in\\s+)?\\d+\\s+(?:seconds?\|minutes?\|hours?)(?:\\s+ago)?(?:\\s\*${[}^{)}]+$)?)/i  
  );  
  const seenMatch \= text.match(/\\bSeen\\s+(\\d+\\s+(?:seconds?\|minutes?\|hours?)\\s+ago)/i);  
  if (dspMatch) stats.dsp \= \`DSP: \${dspMatch\[1\].trim()}\`;  
  else if (seenMatch) stats.dsp \= \`Seen: \${seenMatch\[1\].trim()}\`;

  return stats;  
}

function parseSpawnMessage(text, emojiUrls \= \[\]) {  
  const isUS \= text.includes(":flag\_us:") \|\| text.includes("United States") \|\| text.includes("\\uD83C\\uDDFA\\uD83C\\uDDF8");  
  if (\!isUS) return null;

  let name \= "100% IV Pokemon";  
  let dexNum \= null;

  // Format 1: PokeXperience ("at 12:24859 Impidimp :Dark:")  
  const pokeXMatch \= text.match(/at\\s+\\d{1,2}:\\d{2}(\\d{1,4})\\s+(\[^:\\n\]+?)(?=\\s\*:)/i);  
  if (pokeXMatch) {  
    dexNum \= parseInt(pokeXMatch\[1\], 10);  
    name \= pokeXMatch\[2\].trim();  
  } else {  
    // Format 2: Catch 'Em All (":399: Bidoof :male:")  
    const ceaMatch \= text.match(/:(\\d{1,4}):\\s+(\[^:\\n?\#\]\[^:\\n?\]\*?)(?=\\s\*(?::\|\\?\|\\n\|\$))/i);  
    if (ceaMatch) {  
      dexNum \= parseInt(ceaMatch\[1\], 10);  
      name \= ceaMatch\[2\].trim();  
    }  
  }

  // 3-Tier Icon Fallback: Discord CDN (.png) \-\> PokeAPI \-\> Pokeball  
  let iconUrl \= null;  
  const pokeEmoji \= emojiUrls.find((e) \=\> /^:\\d{1,4}:\$/.test((e.alt \|\| "").trim()));  
  if (pokeEmoji && pokeEmoji.src) {  
    iconUrl \= pokeEmoji.src.split("?")\[0\].replace(/\\.(webp\|gif)\$/i, ".png");  
  }  
  if (\!iconUrl && dexNum && dexNum \>= 1 && dexNum \<= 1025\) {  
    iconUrl \= \`https\://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/other/official-artwork/\${dexNum}.png\`;  
  }  
  if (\!iconUrl) iconUrl \= POKEBALL\_FALLBACK\_ICON;

  // Extract raw coords OR city/state string  
  const coordMatch \= text.match(/(-?\\d{1,2}\\.\\d{3,}),\\s\*(-?\\d{1,3}\\.\\d{3,})/);  
  let rawCoords \= null;  
  let rawLocation \= null;

  if (coordMatch) {  
    rawCoords \= { lat: parseFloat(coordMatch\[1\]), lon: parseFloat(coordMatch\[2\]) };  
  } else {  
    const flagMatch \=  
      text.match(/(?:\\uD83C\\uDDFA\\uD83C\\uDDF8\|:flag\_us:)\\s\*(\[^:\\n\]+?)(?=\\s\*(?::\|Seen\|\\n\|\$))/i) \|\|  
      text.match(/(\[^:\\n\]+,\\s\*United States)/i);  
    if (flagMatch) rawLocation \= flagMatch\[1\].trim();  
  }

  if (\!rawCoords && \!rawLocation) return null;

  return {  
    name,  
    dexNum,  
    iconUrl,  
    stats: extractSpawnStats(text),  
    rawCoords,  
    rawLocation  
  };  
}

module.exports \= { parseSpawnMessage, POKEBALL\_FALLBACK\_ICON };

### **5.4 src/evaluator.js**

const { getConfig, addSpawnHistory } \= require("./storage");  
const { resolveLocation, haversineKm } \= require("./geocoder");  
const { sendAlert } \= require("./notifier");

const dedupCache \= new Map(); // key \-\> { expiresAt, ambiguous, sourceLabel }

function isQuietHoursNow(qh) {  
  if (\!qh \|\| \!qh.enabled) return false;  
  const now \= new Date();  
  const cur \= now.getHours() \* 60 \+ now.getMinutes();  
  const \[sh, sm\] \= (qh.start \|\| "23:00").split(":").map(Number);  
  const \[eh, em\] \= (qh.end \|\| "07:00").split(":").map(Number);  
  const start \= sh \* 60 \+ sm;  
  const end \= eh \* 60 \+ em;  
  return start \<= end ? cur \>= start && cur \< end : cur \>= start \|\| cur \< end;  
}

function cleanupDedup() {  
  const now \= Date.now();  
  for (const \[k, v\] of dedupCache.entries()) {  
    if (v.expiresAt \<= now) dedupCache.delete(k);  
  }  
}

async function evaluateSpawn(parsed, channelMeta) {  
  const cfg \= getConfig();  
  const nameLower \= parsed.name.toLowerCase();  
  const caughtSet \= new Set((cfg.lists.caughtHundos \|\| \[\]).map((s) \=\> s.toLowerCase()));  
  const wishlistSet \= new Set((cfg.lists.wishlist \|\| \[\]).map((s) \=\> s.toLowerCase()));  
  const ignoredCitiesSet \= new Set((cfg.lists.ignoredCities \|\| \[\]).map((s) \=\> s.toLowerCase()));

  const baseRecord \= {  
    pokemon: parsed.name,  
    stats: parsed.stats,  
    channelName: channelMeta.name,  
    location: parsed.rawLocation \|\| (parsed.rawCoords ? \`\${parsed.rawCoords.lat}, \${parsed.rawCoords.lon}\` : "Unknown")  
  };

  // 1\. Caught Hundo Skip  
  if (caughtSet.has(nameLower)) {  
    addSpawnHistory({ ...baseRecord, status: "Skipped", reason: "Caught hundo" });  
    return;  
  }

  // 2\. Geocode & Closest Candidate Distance  
  let candidates \= \[\];  
  let ambiguous \= false;  
  let geoSource \= "raw\_coords";

  if (parsed.rawCoords) {  
    candidates \= \[{ lat: parsed.rawCoords.lat, lon: parsed.rawCoords.lon, state: "" }\];  
  } else {  
    const geo \= await resolveLocation(parsed.rawLocation);  
    if (\!geo \|\| \!geo.candidates \|\| geo.candidates.length \=== 0\) {  
      addSpawnHistory({ ...baseRecord, status: "Skipped", reason: "Geocode failed" });  
      return;  
    }  
    candidates \= geo.candidates;  
    ambiguous \= geo.ambiguous;  
    geoSource \= geo.source;  
  }

  let closest \= null;  
  let minDist \= Infinity;  
  for (const c of candidates) {  
    const d \= haversineKm(cfg.homeLat, cfg.homeLon, c.lat, c.lon);  
    if (d \< minDist) {  
      minDist \= d;  
      closest \= c;  
    }  
  }

  const displayLoc \= (parsed.rawLocation \|\| \`\${closest.lat}, \${closest.lon}\`)  
    .replace(/,\\s\*United States\$/i, "")  
    .trim();  
  const baseCity \= displayLoc.split(",")\[0\].trim().toLowerCase();

  baseRecord.distanceKm \= minDist;  
  baseRecord.ambiguous \= ambiguous;  
  baseRecord.geoSource \= geoSource;  
  baseRecord.location \= ambiguous && closest.state ? \`\${displayLoc} (matched \${closest.state})\` : displayLoc;

  // 3\. Distance & Ambiguity Exclusions  
  if (minDist \> cfg.maxKm) {  
    addSpawnHistory({ ...baseRecord, status: "Skipped", reason: \`Too far (\${minDist} km)\` });  
    return;  
  }  
  if (ambiguous && (ignoredCitiesSet.has(displayLoc.toLowerCase()) \|\| ignoredCitiesSet.has(baseCity))) {  
    addSpawnHistory({ ...baseRecord, status: "Skipped", reason: "Ignored ambiguous city" });  
    return;  
  }  
  if (ambiguous && (cfg.filters.locationMode \|\| "all") \=== "verified") {  
    addSpawnHistory({ ...baseRecord, status: "Skipped", reason: "Verified-only filter" });  
    return;  
  }

  // 4\. Cross-Channel Deduplication (with Smart Verified Upgrade)  
  cleanupDedup();  
  let verifiedUpgrade \= false;  
  if (cfg.filters.dedupEnabled) {  
    const dedupKey \= \`$nameLower|${baseCity}\|$parsed.stats.cp||"any"|${parsed.stats.lvl \|\| "any"}\`;  
    const prev \= dedupCache.get(dedupKey);  
    if (prev) {  
      if (prev.ambiguous && \!ambiguous) {  
        verifiedUpgrade \= true;  
      } else {  
        addSpawnHistory({ ...baseRecord, status: "Deduped", reason: \`Already alerted via \${prev.sourceLabel}\` });  
        return;  
      }  
    }  
    const ttlMs \= (cfg.filters.dedupMinutes \|\| 15\) \* 60 \* 1000;  
    dedupCache.set(dedupKey, { expiresAt: Date.now() \+ ttlMs, ambiguous, sourceLabel: channelMeta.name });  
  }

  // 5\. Wishlist, Min Level, and Showcase Size Rules  
  const isWishlist \= wishlistSet.has(nameLower);  
  const alwaysSizes \= (cfg.filters.alwaysAlertSizes \|\| \[\]).map((s) \=\> s.toUpperCase());  
  const isShowcaseSize \= parsed.stats.size && alwaysSizes.includes(parsed.stats.size.toUpperCase());

  if (\!isWishlist && \!isShowcaseSize && cfg.filters.minLevel \> 0 && typeof parsed.stats.lvl \=== "number") {  
    if (parsed.stats.lvl \< cfg.filters.minLevel) {  
      addSpawnHistory({ ...baseRecord, status: "Skipped", reason: \`Level \${parsed.stats.lvl} \< \${cfg.filters.minLevel}\` });  
      return;  
    }  
  }

  // 6\. Quiet Hours & Priority Determination  
  let priority \= isWishlist ? 5 : 4;  
  const inQuietHours \= isQuietHoursNow(cfg.quietHours);

  if (inQuietHours && \!(isWishlist && cfg.quietHours.wishlistBypasses)) {  
    const qMode \= cfg.quietHours.mode \|\| "silent";  
    if (qMode \=== "drop" \|\| qMode \=== "log\_only") {  
      addSpawnHistory({ ...baseRecord, status: "Quiet Hours", reason: \`Suppressed (\${qMode})\` });  
      return;  
    }  
    priority \= 1; // Silent notification  
  }

  // 7\. Build Message & Dispatch  
  const prefix \= isWishlist ? "\[VIP\] " : ambiguous ? "\[AMBIGUOUS\] " : "\[VERIFIED\] ";  
  const upgradeTag \= verifiedUpgrade ? " (Verified Update)" : "";  
  const title \= \`$prefix${parsed.name} ($minDistkm)${upgradeTag}\`;

  const s \= parsed.stats \|\| {};  
  const statLine \= \[  
    s.iv ? \`IV \${s.iv}\` : null,  
    s.cp ? \`CP \${s.cp}\` : null,  
    s.lvl \!== undefined ? \`LVL \${s.lvl}\` : null,  
    s.size ? \`Size \${s.size}\` : null  
  \].filter(Boolean).join(" \| ");

  const lines \= \[\];  
  if (statLine) lines.push(statLine);  
  if (s.dsp) lines.push(s.dsp);  
  lines.push(\`Location: $baseRecord.location(${minDist} km)\`);  
  lines.push(\`Status: $ambiguous?"Ambiguouscityname(multiplestates)":"Verifiedlocation"[${geoSource}\]\`);  
  lines.push(\`Source: \${channelMeta.name}\`);

  const delivery \= await sendAlert({  
    title,  
    body: lines.join("\\n"),  
    iconUrl: parsed.iconUrl,  
    ambiguous,  
    priority  
  });

  addSpawnHistory({  
    ...baseRecord,  
    status: "Alerted",  
    reason: \`\${delivery} (P$priority)${isWishlist ? " VIP" : ""}\`  
  });  
}

module.exports \= { evaluateSpawn };

### **5.5 src/notifier.js**

const { getConfig } \= require("./storage");  
const { POKEBALL\_FALLBACK\_ICON } \= require("./parser");

function getFormattedTime() {  
  return new Date().toLocaleTimeString(\[\], { hour: "2-digit", minute: "2-digit", second: "2-digit" });  
}

async function sendDiscordWebhook({ title, body, iconUrl, ambiguous, footerText }) {  
  const cfg \= getConfig();  
  const url \= cfg.notifications.webhookUrl;  
  if (\!url) return "discord\_not\_configured";

  const res \= await fetch(url, {  
    method: "POST",  
    headers: { "Content-Type": "application/json" },  
    body: JSON.stringify({  
      embeds: \[  
        {  
          title,  
          description: body,  
          color: ambiguous ? 16761095 : 5763719,  
          thumbnail: { url: iconUrl \|\| POKEBALL\_FALLBACK\_ICON },  
          footer: { text: footerText }  
        }  
      \]  
    })  
  });  
  return res.ok ? "discord\_ok" : \`discord\_http\_\${res.status}\`;  
}

async function sendAlert({ title, body, iconUrl, ambiguous \= false, priority \= 4 }) {  
  const cfg \= getConfig();  
  const mode \= (cfg.notifications.channel \|\| "default").toLowerCase();  
  const footerText \= \`Sent at \${getFormattedTime()}\`;

  if (cfg.notifications.dryRun) {  
    console.log(\`\[Notifier\] DRY-RUN (\${mode}): \${title}\`);  
    return "dry\_run";  
  }

  if (mode \=== "discord") {  
    return sendDiscordWebhook({ title, body, iconUrl, ambiguous, footerText });  
  }

  if (cfg.notifications.ntfyTopic) {  
    try {  
      const res \= await fetch("https\://ntfy.sh/", {  
        method: "POST",  
        headers: { "Content-Type": "application/json" },  
        body: JSON.stringify({  
          topic: cfg.notifications.ntfyTopic,  
          title,  
          message: \`\${body}\\n\${footerText}\`,  
          priority,  
          icon: iconUrl \|\| POKEBALL\_FALLBACK\_ICON  
        })  
      });  
      if (res.ok) return "ntfy\_ok";  
      console.warn(\`\[Notifier\] ntfy failed (HTTP \${res.status})\`);  
    } catch (err) {  
      console.warn("\[Notifier\] ntfy network error:", err.message);  
    }  
  }

  if (mode \=== "default") {  
    return sendDiscordWebhook({ title, body, iconUrl, ambiguous, footerText });  
  }  
  return "ntfy\_failed";  
}

module.exports \= { sendAlert };

### **5.6 src/monitor.js (Dynamic Playwright Tab Manager & Watchdog)**

const path \= require("path");  
const { chromium } \= require("playwright");  
const { DATA\_DIR, getConfig } \= require("./storage");  
const { parseSpawnMessage } \= require("./parser");  
const { evaluateSpawn } \= require("./evaluator");  
const { sendAlert } \= require("./notifier");

let context \= null;  
const activeTabs \= new Map(); // channelId \-\> { page, channel, status, lastMessageAt, messageCount, error }  
let lastGlobalMessageAt \= Date.now();  
let watchdogAlerted \= false;

async function startMonitor() {  
  const profileDir \= path.join(DATA\_DIR, "chrome-profile");  
  context \= await chromium.launchPersistentContext(profileDir, {  
    headless: true,  
    viewport: { width: 1280, height: 800 },  
    args: \["--disable-blink-features=AutomationControlled"\]  
  });

  await syncChannels();

  // Watchdog: check every 5 minutes for stalled channels (30-min silence)  
  setInterval(async () \=\> {  
    const enabledCount \= Array.from(activeTabs.values()).filter((t) \=\> t.status \=== "active").length;  
    if (enabledCount \> 0 && Date.now() \- lastGlobalMessageAt \> 30 \* 60 \* 1000 && \!watchdogAlerted) {  
      watchdogAlerted \= true;  
      await sendAlert({  
        title: "\[WATCHDOG\] PoGo Monitor Stalled",  
        body: "No Discord messages received across active channels for 30+ minutes. Check container or Discord login.",  
        priority: 3  
      });  
    }  
  }, 5 \* 60 \* 1000);  
}

async function openChannelTab(ch) {  
  const state \= {  
    page: null,  
    channel: ch,  
    status: "starting",  
    lastMessageAt: null,  
    messageCount: 0,  
    error: null  
  };  
  activeTabs.set(ch.id, state);

  try {  
    const page \= await context.newPage();  
    state.page \= page;

    await page.exposeFunction("\_\_pogoOnMessage", async (payload) \=\> {  
      state.lastMessageAt \= new Date().toISOString();  
      state.messageCount \+= 1;  
      lastGlobalMessageAt \= Date.now();  
      watchdogAlerted \= false;

      const parsed \= parseSpawnMessage(payload.text, payload.emojis);  
      if (parsed) {  
        await evaluateSpawn(parsed, { id: ch.id, name: ch.name \|\| payload.title });  
      }  
    });

    await page.goto(ch.url, { waitUntil: "domcontentloaded", timeout: 45000 });  
    await page.waitForSelector('\[id^="chat-messages-"\]', { timeout: 30000 }).catch(() \=\> {});

    if (page.url().includes("/login")) {  
      state.status \= "login\_required";  
      state.error \= "Redirected to Discord login. Run npm run login.";  
      return;  
    }

    await page.evaluate(() \=\> {  
      const seen \= new Set();  
      document.querySelectorAll('\[id^="chat-messages-"\]').forEach((n) \=\> seen.add(n.id));

      function handleNode(node) {  
        if (\!node.id \|\| seen.has(node.id)) return;  
        seen.add(node.id);  
        setTimeout(() \=\> {  
          const clone \= node.cloneNode(true);  
          const emojis \= Array.from(node.querySelectorAll('img\[src\*="cdn.discordapp.com/emojis/"\]')).map((img) \=\> ({  
            alt: img.alt \|\| "",  
            src: img.src \|\| ""  
          }));  
          clone.querySelectorAll("img\[alt\]").forEach((img) \=\> img.replaceWith(document.createTextNode(img.alt)));  
          window.\_\_pogoOnMessage({ text: clone.innerText \|\| "", emojis, title: document.title });  
        }, 300);  
      }

      const observer \= new MutationObserver((mutations) \=\> {  
        for (const m of mutations) {  
          for (const node of m.addedNodes) {  
            if (node.nodeType \=== 1\) {  
              if (node.id && node.id.startsWith("chat-messages-")) handleNode(node);  
              else if (node.querySelectorAll) node.querySelectorAll('\[id^="chat-messages-"\]').forEach(handleNode);  
            }  
          }  
        }  
      });  
      observer.observe(document.body, { childList: true, subtree: true });  
    });

    state.status \= "active";  
  } catch (err) {  
    state.status \= "error";  
    state.error \= err.message;  
  }  
}

async function closeChannelTab(channelId) {  
  const entry \= activeTabs.get(channelId);  
  if (\!entry) return;  
  try {  
    if (entry.page) await entry.page.close();  
  } catch {}  
  activeTabs.delete(channelId);  
}

async function syncChannels() {  
  if (\!context) return;  
  const cfg \= getConfig();  
  const desired \= new Map((cfg.channels \|\| \[\]).filter((c) \=\> c.enabled).map((c) \=\> \[c.id, c\]));

  // Close removed or disabled tabs  
  for (const existingId of Array.from(activeTabs.keys())) {  
    const entry \= activeTabs.get(existingId);  
    const target \= desired.get(existingId);  
    if (\!target \|\| target.url \!== entry.channel.url) {  
      await closeChannelTab(existingId);  
    } else {  
      entry.channel.name \= target.name;  
    }  
  }

  // Open newly added or newly enabled tabs  
  for (const \[id, ch\] of desired.entries()) {  
    if (\!activeTabs.has(id)) {  
      await openChannelTab(ch);  
    }  
  }  
}

function getChannelStatuses() {  
  const cfg \= getConfig();  
  return (cfg.channels \|\| \[\]).map((ch) \=\> {  
    const live \= activeTabs.get(ch.id);  
    return {  
      id: ch.id,  
      name: ch.name,  
      url: ch.url,  
      enabled: ch.enabled,  
      status: \!ch.enabled ? "disabled" : live ? live.status : "stopped",  
      lastMessageAt: live ? live.lastMessageAt : null,  
      messageCount: live ? live.messageCount : 0,  
      error: live ? live.error : null  
    };  
  });  
}

module.exports \= { startMonitor, syncChannels, getChannelStatuses };

### **5.7 src/login.js & src/index.js**

// \--- src/login.js (Run once locally to save Discord session into ./data/chrome-profile) \---  
const path \= require("path");  
const { chromium } \= require("playwright");  
const { DATA\_DIR } \= require("./storage");

(async () \=\> {  
  const profileDir \= path.join(DATA\_DIR, "chrome-profile");  
  console.log("Opening browser for one-time Discord login. Close the window after logging in.");  
  const ctx \= await chromium.launchPersistentContext(profileDir, { headless: false });  
  const page \= await ctx.newPage();  
  await page.goto("https\://discord.com/login");  
  ctx.on("close", () \=\> process.exit(0));  
})();

// \--- src/index.js (Main entry point) \---  
const { loadConfig, loadPhotonCache } \= require("./storage");  
const { loadLocalCities } \= require("./geocoder");  
const { startMonitor } \= require("./monitor");  
const { startServer } \= require("./server");

(async () \=\> {  
  loadConfig();  
  loadPhotonCache();  
  loadLocalCities();  
  startServer();  
  await startMonitor();  
  console.log("\[System\] PoGo Hundo Monitor v5.0 running.");  
})();

### **5.8 src/server.js (Express REST API)**

const path \= require("path");  
const express \= require("express");  
const { getConfig, saveConfig, getSpawnHistory } \= require("./storage");  
const { syncChannels, getChannelStatuses } \= require("./monitor");  
const { sendAlert } \= require("./notifier");

function startServer() {  
  const app \= express();  
  app.use(express.json());  
  app.use(express.static(path.join(\_\_dirname, "..", "public")));

  // Status & Spawn History  
  app.get("/api/status", (req, res) \=\> {  
    res.json({  
      uptimeSec: Math.floor(process.uptime()),  
      channels: getChannelStatuses(),  
      history: getSpawnHistory()  
    });  
  });

  // Full Config Read/Update  
  app.get("/api/config", (req, res) \=\> res.json(getConfig()));  
  app.put("/api/config", async (req, res) \=\> {  
    const updated \= saveConfig(req.body);  
    await syncChannels();  
    res.json(updated);  
  });

  // Channel CRUD (triggers live Playwright tab sync)  
  app.post("/api/channels", async (req, res) \=\> {  
    const { name, url } \= req.body;  
    if (\!url \|\| \!url.includes("discord.com/channels/")) {  
      return res.status(400).json({ error: "Valid Discord channel URL required" });  
    }  
    const cfg \= getConfig();  
    const newCh \= { id: \`ch-\${Date.now()}\`, name: name \|\| "Discord Channel", url: url.trim(), enabled: true };  
    cfg.channels.push(newCh);  
    saveConfig(cfg);  
    await syncChannels();  
    res.json(newCh);  
  });

  app.patch("/api/channels/:id/toggle", async (req, res) \=\> {  
    const cfg \= getConfig();  
    const ch \= cfg.channels.find((c) \=\> c.id \=== req.params.id);  
    if (\!ch) return res.status(404).json({ error: "Channel not found" });  
    ch.enabled \= \!ch.enabled;  
    saveConfig(cfg);  
    await syncChannels();  
    res.json(ch);  
  });

  app.delete("/api/channels/:id", async (req, res) \=\> {  
    const cfg \= getConfig();  
    cfg.channels \= cfg.channels.filter((c) \=\> c.id \!== req.params.id);  
    saveConfig(cfg);  
    await syncChannels();  
    res.json({ ok: true });  
  });

  // Test Notification  
  app.post("/api/test-alert", async (req, res) \=\> {  
    const result \= await sendAlert({  
      title: "\[TEST\] Pikachu (5 km)",  
      body: "IV 100.00 (15/15/15) \| CP 649 \| LVL 21 \| Size M\\nLocation: St. Louis (5 km)\\nSource: Web Dashboard Test",  
      iconUrl: "https\://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/other/official-artwork/25.png",  
      ambiguous: false,  
      priority: 4  
    });  
    res.json({ result });  
  });

  const port \= process.env.PORT \|\| 3000;  
  app.listen(port, () \=\> console.log(\`\[Dashboard\] Admin UI running at http\://localhost:\${port}\`));  
}

module.exports \= { startServer };

## **6\. Admin Web Dashboard Specification (public/index.html)**

The implementing agent must create a single-file, responsive dark-theme dashboard at public/index.html (Discord palette: background \#1e1f22, cards \#2b2d31, accent \#5865f2) with zero build tools. It must poll GET /api/status every 5 seconds and include the following 4 tabs:

| Tab | UI Elements & Admin Controls | API Binding |
| :---- | :---- | :---- |
| **1\. Overview & Live Feed** | Header showing Container Uptime and Active Channel Count. Grid of channel status cards (Green \= active, Gray \= disabled, Red \= error/login\_required, showing Last Message Time & Message Count). Live table of last 50 spawns with columns: Time, Pokemon, Stats, Location, Distance, Channel, Status Badge (Alerted/Skipped/Deduped/Quiet Hours), Reason. | GET /api/status (5s poll) |
| **2\. Channel Manager** | Add Channel form (Friendly Name \+ Discord Channel URL). Table of all configured channels with live Status Badge, an **Enable / Disable** toggle button, and a **Remove** button. | POST /api/channels, PATCH /api/channels/:id/toggle, DELETE /api/channels/:id |
| **3\. Lists Manager** | Three tag-chip panels with text input \+ Add button (supports comma-separated bulk entry) and clickable \[x\] remove button on each chip: (A) **Caught Hundos (Deny List)**, (B) **Priority Wishlist (VIP / Allow List)**, (C) **Ignored Ambiguous Cities**. | GET /api/config, PUT /api/config |
| **4\. Settings & Filters** | Home Lat/Lon, Max Radius (km), Notification Channel dropdown (Default / ntfy Only / Discord Only), ntfy Topic, Discord Webhook URL, Dry-Run checkbox, Location Filter dropdown (All / Verified Only), Min Level input, Showcase Sizes checkboxes (XXL/XXS/HXXL/HXXS), Deduplication toggle \+ TTL minutes, Quiet Hours toggle \+ Start/End time pickers \+ Mode dropdown (Silent / Log Only / Drop) \+ Wishlist Bypass checkbox, Save button, and **Send Test Alert** button. | GET /api/config, PUT /api/config, POST /api/test-alert |

## **7\. Deployment & Verification Checklist**

> 1. **Download Offline Cities Database:** Download SimpleMaps US Cities Basic CSV from [https\://simplemaps.com/data/us-cities](https://simplemaps.com/data/us-cities) and save it as ./data/uscities.csv.  
> 2. **Syntax & Dependency Check (Agent Verification):** Run npm install and verify every file with node \--check src/\*.js.  
> 3. **One-Time Discord Login (Operator Step):** On a desktop machine, run npm run login, sign into Discord (complete any 2FA/captcha), and close the browser window. Confirm ./data/chrome-profile/ is populated.  
> 4. **Launch Docker Container:** Run docker compose up \-d \--build and confirm logs via docker compose logs \-f show: \[Geocoder\] Loaded 31262 US cities and \[Dashboard\] Admin UI running at http\://localhost:3000.  
> 5. **Configure via Web Dashboard:** Open http\://localhost:3000, enter your Home Lat/Lon, ntfy Topic, and Discord Webhook in Tab 4, add your Discord channel URLs in Tab 2, and verify their cards turn green (active) in Tab 1\.  
> 6. **End-to-End Test:** Click **Send Test Alert** in Tab 4 and verify the test Pikachu card arrives on your phone. Toggle a channel off and back on in Tab 2 to confirm live Playwright tab syncing without restarting Docker.