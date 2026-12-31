// ==UserScript==
// @name         Discord PoGo Nearby Hundo Monitor
// @namespace    http://tampermonkey.net/
// @version      4.0
// @description  Monitors Discord for nearby 100% IV spawns, ntfy.sh primary + Discord Webhook fallback, 3-tier Pokémon icons, and osm_tag=place filtering
// @match        https://discord.com/channels/*
// @grant        GM_xmlhttpRequest
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_registerMenuCommand
// @connect      photon.komoot.io
// @connect      ntfy.sh
// @connect      discord.com
// ==/UserScript==

(function () {
    'use strict';

    const POKEBALL_FALLBACK_ICON = "https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/items/poke-ball.png";

    // ===== 1. PERSISTENT STORAGE =====
    const FALLBACK_DEFAULTS = GM_getValue("pogo_config", {
        homeLat: 0,
        homeLon: 0,
        maxKm: 50,
        ntfyTopic: "",
        webhookUrl: "",
        dryRun: false
    });

    // Pull defaults from the local Tampermonkey Loader if present, then layer any saved menu overrides on top
    const BASE_DEFAULTS = (typeof LOCAL_DEFAULTS !== "undefined") ? LOCAL_DEFAULTS : FALLBACK_DEFAULTS;
    let CONFIG = { ...BASE_DEFAULTS, ...GM_getValue("pogo_config", {}) };

    // Bumped to v5 so old street-name false positives get re-checked with osm_tag=place
    const geoCache = new Map(Object.entries(GM_getValue("pogo_geo_cache_v5", {})));
    let caughtHundos = new Set(GM_getValue("pogo_caught_hundos", []).map(n => n.toLowerCase()));
    let ignoredCities = new Set(GM_getValue("pogo_ignored_cities", ["arnold"]).map(c => c.toLowerCase()));

    function saveGeoCache() {
        GM_setValue("pogo_geo_cache_v5", Object.fromEntries(geoCache));
    }
    function saveCaughtHundos() {
        GM_setValue("pogo_caught_hundos", Array.from(caughtHundos));
    }
    function saveIgnoredCities() {
        GM_setValue("pogo_ignored_cities", Array.from(ignoredCities));
    }

    // ===== 2. TAMPERMONKEY MENU COMMANDS =====
    GM_registerMenuCommand("⚙️ Update Settings (Coords / KM / ntfy / Webhook)", () => {
        const lat = prompt("Home Latitude:", CONFIG.homeLat);
        if (lat === null) return;
        const lon = prompt("Home Longitude:", CONFIG.homeLon);
        if (lon === null) return;
        const km = prompt("Max Distance (km):", CONFIG.maxKm);
        if (km === null) return;
        const topic = prompt("ntfy.sh Topic (Primary):", CONFIG.ntfyTopic);
        if (topic === null) return;
        const webhook = prompt("Private Discord Webhook URL (Fallback - leave blank to disable):", CONFIG.webhookUrl || "");
        if (webhook === null) return;

        CONFIG = {
            ...CONFIG,
            homeLat: parseFloat(lat),
            homeLon: parseFloat(lon),
            maxKm: parseFloat(km),
            ntfyTopic: topic.trim(),
            webhookUrl: webhook.trim()
        };
        GM_setValue("pogo_config", CONFIG);
        alert(`Settings saved!\nLocation: ${CONFIG.homeLat}, ${CONFIG.homeLon}\nRadius: ${CONFIG.maxKm} km\nntfy Topic: ${CONFIG.ntfyTopic}\nDiscord Fallback: ${CONFIG.webhookUrl ? "Configured" : "Not set"}`);
    });

    GM_registerMenuCommand("➕ Add Caught Hundo(s)", () => {
        const input = prompt("Enter Pokémon name(s) to skip (comma-separated, e.g. Impidimp, Starly):");
        if (!input) return;
        input.split(",").map(s => s.trim().toLowerCase()).filter(Boolean).forEach(n => caughtHundos.add(n));
        saveCaughtHundos();
        alert(`Updated! Now skipping ${caughtHundos.size} Pokémon.`);
    });

    GM_registerMenuCommand("📋 View / Edit Caught Hundo List", () => {
        const current = Array.from(caughtHundos).sort().join(", ");
        const updated = prompt("Edit caught hundo skip list (comma-separated):", current);
        if (updated === null) return;
        caughtHundos = new Set(updated.split(",").map(s => s.trim().toLowerCase()).filter(Boolean));
        saveCaughtHundos();
        alert(`Saved (${caughtHundos.size} Pokémon).`);
    });

    GM_registerMenuCommand("🚫 Add Ignored Ambiguous City", () => {
        const input = prompt("Enter noisy/false-positive city name(s) to skip (comma-separated, e.g. Arnold, Glendale):");
        if (!input) return;
        input.split(",").map(s => s.trim().toLowerCase()).filter(Boolean).forEach(c => ignoredCities.add(c));
        saveIgnoredCities();
        alert(`Updated! Now ignoring ${ignoredCities.size} ambiguous cities.`);
    });

    GM_registerMenuCommand("🗺️ View / Edit Ignored Cities", () => {
        const current = Array.from(ignoredCities).sort().join(", ");
        const updated = prompt("Edit ignored ambiguous cities (comma-separated):", current);
        if (updated === null) return;
        ignoredCities = new Set(updated.split(",").map(s => s.trim().toLowerCase()).filter(Boolean));
        saveIgnoredCities();
        alert(`Saved (${ignoredCities.size} ignored cities).`);
    });

    GM_registerMenuCommand("🧪 Toggle Dry-Run Mode", () => {
        CONFIG.dryRun = !CONFIG.dryRun;
        GM_setValue("pogo_config", CONFIG);
        alert(`Dry-Run Mode is now: ${CONFIG.dryRun ? "ON (console only)" : "OFF (live alerts)"}`);
    });

    GM_registerMenuCommand("🔔 Test Alerts (ntfy + Webhook)", () => {
        const testIcon = "https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/other/official-artwork/25.png";
        sendPhoneAlert(
            "✅ Pikachu (Test Alert)",
            "Pokemon: Pikachu\nDistance: 5 km\nLocation: St. Louis\nStatus: ✅ Verified location\nSource: Test / Manual Check",
            testIcon,
            false
        );
        if (CONFIG.webhookUrl) {
            sendDiscordFallback(
                "✅ Pikachu (Webhook Test)",
                "Pokemon: Pikachu\nDistance: 5 km\nLocation: St. Louis\nStatus: ✅ Verified location\nSource: Test / Manual Check",
                testIcon,
                false
            );
        }
        alert("Test alert(s) triggered! Check your phone and DevTools Console.");
    });

    // ===== 3. HELPER FUNCTIONS =====
    const seenMessages = new Set();
    const requestQueue = [];
    let isProcessingQueue = false;

    function getServerAndChannel() {
        const cleanTitle = document.title.replace(/^(\(\d+\)|•)\s*/, "");
        const parts = cleanTitle.split(" | ");
        if (parts.length >= 3) {
            return { channel: parts[1].trim(), server: parts.slice(2).join(" | ").trim() };
        }
        return { channel: parts[1] ? parts[1].trim() : "Unknown Channel", server: "Discord" };
    }

    function haversineKm(lat1, lon1, lat2, lon2) {
        const R = 6371;
        const dLat = (lat2 - lat1) * Math.PI / 180;
        const dLon = (lon2 - lon1) * Math.PI / 180;
        const a = Math.sin(dLat / 2) ** 2 +
                  Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) *
                  Math.sin(dLon / 2) ** 2;
        return Math.round(R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
    }

    function getFullMessageText(node) {
        const clone = node.cloneNode(true);
        clone.querySelectorAll('img[alt]').forEach(img => {
            img.replaceWith(document.createTextNode(img.alt));
        });
        return clone.innerText || "";
    }

    function extractPokemonInfo(text, node) {
        let name = "100% IV Pokémon";
        let dexNum = null;

        // 1. PokeXperience format: "at 12:24859 Impidimp :Dark:"
        const pokeXMatch = text.match(/at\s+\d{1,2}:\d{2}(\d{1,4})\s+([^:\n]+?)(?=\s*:)/i);
        if (pokeXMatch) {
            dexNum = parseInt(pokeXMatch[1], 10);
            name = pokeXMatch[2].trim();
        } else {
            // 2. Catch 'Em All format: ":399: Bidoof :male:"
            const ceaMatch = text.match(/:(\d{1,4}):\s+([^:\n♂♀?#][^:\n♂♀?]*?)(?=\s*(?::|♂|♀|\?|\n|$))/i);
            if (ceaMatch) {
                dexNum = parseInt(ceaMatch[1], 10);
                name = ceaMatch[2].trim();
            }
        }

        // 3-Tier Icon Fallback: Discord CDN Emoji (.png) -> PokeAPI Artwork -> Pokéball
        let iconUrl = null;

        // Tier 1: Look for Discord CDN custom emoji matching the Pokédex number (e.g. alt=":399:")
        const imgs = Array.from(node.querySelectorAll('img[src*="cdn.discordapp.com/emojis/"]'));
        const pokeImg = imgs.find(img => /^:\d{1,4}:$/.test((img.alt || "").trim()));
        if (pokeImg && pokeImg.src) {
            // Convert .webp or .gif to .png so ntfy.sh Android supports it reliably
            iconUrl = pokeImg.src.split("?")[0].replace(/\.(webp|gif)$/i, ".png");
        }

        // Tier 2: PokeAPI official artwork using Pokédex number
        if (!iconUrl && dexNum && dexNum >= 1 && dexNum <= 1025) {
            iconUrl = `https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/other/official-artwork/${dexNum}.png`;
        }

        // Tier 3: Guaranteed Pokéball fallback
        if (!iconUrl) {
            iconUrl = POKEBALL_FALLBACK_ICON;
        }

        return { name, iconUrl };
    }

    // ===== 4. NOTIFICATIONS (ntfy.sh Primary -> Discord Webhook Fallback) =====
    function sendDiscordFallback(title, body, iconUrl, ambiguous) {
        if (!CONFIG.webhookUrl) {
            console.warn("[PoGo Monitor] Discord Webhook fallback not configured.");
            return;
        }
        GM_xmlhttpRequest({
            method: "POST",
            url: CONFIG.webhookUrl,
            headers: { "Content-Type": "application/json" },
            data: JSON.stringify({
                embeds: [{
                    title: title,
                    description: body,
                    color: ambiguous ? 16761095 : 5763719, // Yellow for ambiguous, Green for verified
                    thumbnail: { url: iconUrl || POKEBALL_FALLBACK_ICON }
                }]
            }),
            onload: function (res) {
                if (res.status >= 200 && res.status < 300) {
                    console.log(`[PoGo Monitor] FALLBACK DELIVERED (Discord Webhook): ${title}`);
                } else {
                    console.error(`[PoGo Monitor] DISCORD WEBHOOK FAILED (HTTP ${res.status}):`, res.responseText);
                }
            },
            onerror: function (err) {
                console.error("[PoGo Monitor] DISCORD WEBHOOK NETWORK ERROR:", err);
            }
        });
    }

    function sendPhoneAlert(title, body, iconUrl, ambiguous = false) {
        if (CONFIG.dryRun) {
            console.log(`[PoGo Monitor] DRY-RUN ALERT: ${title} | ${body.replace(/\n/g, " | ")} | Icon: ${iconUrl}`);
            return;
        }
        GM_xmlhttpRequest({
            method: "POST",
            url: "https://ntfy.sh/",
            headers: { "Content-Type": "application/json" },
            data: JSON.stringify({
                topic: CONFIG.ntfyTopic,
                title: title,
                message: body,
                priority: 4,
                icon: iconUrl || POKEBALL_FALLBACK_ICON
            }),
            onload: function (res) {
                if (res.status === 200) {
                    console.log(`[PoGo Monitor] ALERT DELIVERED (ntfy HTTP 200): ${title}`);
                } else {
                    console.warn(`[PoGo Monitor] NTFY FAILED (HTTP ${res.status}) -> Falling back to Discord Webhook`);
                    sendDiscordFallback(title, body, iconUrl, ambiguous);
                }
            },
            onerror: function () {
                console.warn("[PoGo Monitor] NTFY NETWORK ERROR -> Falling back to Discord Webhook");
                sendDiscordFallback(title, body, iconUrl, ambiguous);
            }
        });
    }

    function handleCoords(locationQuery, candidates, pokeInfo, ambiguous = false) {
        if (!candidates || candidates.length === 0) return;

        let closest = null;
        let minDist = Infinity;
        for (const c of candidates) {
            const d = haversineKm(CONFIG.homeLat, CONFIG.homeLon, c.lat, c.lon);
            if (d < minDist) {
                minDist = d;
                closest = c;
            }
        }

        const displayLoc = locationQuery.replace(/,\s*United States$/i, "").trim();
        const baseCity = displayLoc.split(",")[0].trim().toLowerCase();

        if (ambiguous && (ignoredCities.has(displayLoc.toLowerCase()) || ignoredCities.has(baseCity))) {
            console.log(`[PoGo Monitor] Skipped known ambiguous city: "${displayLoc}" (${pokeInfo.name})`);
            return;
        }

        const icon = ambiguous ? "⚠️" : "✅";
        const matchedState = ambiguous && closest.state ? ` (matched ${closest.state})` : "";
        const statusText = ambiguous
            ? "⚠️ Ambiguous city name (multiple states)"
            : "✅ Verified location";

        const { server, channel } = getServerAndChannel();
        console.log(`[PoGo Monitor] Checked ${pokeInfo.name} in "${displayLoc}"${matchedState} -> ${minDist} km ${icon} [${server} / ${channel}]`);

        if (minDist <= CONFIG.maxKm) {
            sendPhoneAlert(
                `${icon} ${pokeInfo.name} (${minDist} km)`,
                `Pokemon: ${pokeInfo.name}\nDistance: ${minDist} km\nLocation: ${displayLoc}${matchedState}\nStatus: ${statusText}\nSource: ${server} / ${channel}`,
                pokeInfo.iconUrl,
                ambiguous
            );
        }
    }

    // ===== 5. RATE-LIMITED GEOCODER QUEUE (limit=5 + osm_tag=place) =====
    function processQueue() {
        if (isProcessingQueue || requestQueue.length === 0) return;
        isProcessingQueue = true;

        const { locationQuery, pokeInfo } = requestQueue.shift();

        if (geoCache.has(locationQuery)) {
            const cached = geoCache.get(locationQuery);
            if (cached) handleCoords(locationQuery, cached.candidates, pokeInfo, cached.ambiguous);
            isProcessingQueue = false;
            setTimeout(processQueue, 50);
            return;
        }

        GM_xmlhttpRequest({
            method: "GET",
            url: `https://photon.komoot.io/api/?q=${encodeURIComponent(locationQuery)}&limit=5&lat=${CONFIG.homeLat}&lon=${CONFIG.homeLon}&osm_tag=place`,
            onload: function (res) {
                if (res.status !== 200 || res.responseText.trim().startsWith("<")) {
                    console.log(`[PoGo Monitor] HTTP ${res.status} for "${locationQuery}"`);
                } else {
                    try {
                        const data = JSON.parse(res.responseText);
                        if (data.features && data.features.length > 0) {
                            const usFeatures = data.features.filter(f => f.properties && f.properties.countrycode === "US");
                            const pool = usFeatures.length > 0 ? usFeatures : data.features;

                            const candidates = pool.map(f => ({
                                lat: f.geometry.coordinates[1],
                                lon: f.geometry.coordinates[0],
                                state: (f.properties && f.properties.state) || ""
                            }));

                            const states = new Set(candidates.map(c => c.state).filter(Boolean));
                            const entry = { candidates, ambiguous: states.size > 1 };

                            geoCache.set(locationQuery, entry);
                            saveGeoCache();
                            handleCoords(locationQuery, entry.candidates, pokeInfo, entry.ambiguous);
                        } else {
                            geoCache.set(locationQuery, null);
                            saveGeoCache();
                        }
                    } catch (e) {
                        console.error("[PoGo Monitor] Parse error:", e);
                    }
                }
                setTimeout(() => {
                    isProcessingQueue = false;
                    processQueue();
                }, 1500);
            },
            onerror: function () {
                setTimeout(() => {
                    isProcessingQueue = false;
                    processQueue();
                }, 1500);
            }
        });
    }

    function checkLocation(locationQuery, pokeInfo) {
        if (geoCache.has(locationQuery)) {
            const cached = geoCache.get(locationQuery);
            if (cached) handleCoords(locationQuery, cached.candidates, pokeInfo, cached.ambiguous);
            return;
        }
        requestQueue.push({ locationQuery, pokeInfo });
        processQueue();
    }

    // ===== 6. MESSAGE PARSER & OBSERVER =====
    function processMessage(node) {
        const msgId = node.id;
        if (!msgId || seenMessages.has(msgId)) return;
        seenMessages.add(msgId);

        setTimeout(() => {
            const text = getFullMessageText(node);

            const isUS = text.includes("🇺🇸") || text.includes(":flag_us:") || text.includes("United States");
            if (!isUS) return;

            const pokeInfo = extractPokemonInfo(text, node);
            if (caughtHundos.has(pokeInfo.name.toLowerCase())) {
                console.log(`[PoGo Monitor] Skipped caught hundo: ${pokeInfo.name}`);
                return;
            }

            // 1. Raw coordinates
            const coordMatch = text.match(/(-?\d{1,2}\.\d{3,}),\s*(-?\d{1,3}\.\d{3,})/);
            if (coordMatch) {
                const lat2 = parseFloat(coordMatch[1]);
                const lon2 = parseFloat(coordMatch[2]);
                handleCoords(`${lat2}, ${lon2}`, [{ lat: lat2, lon: lon2, state: "" }], pokeInfo, false);
                return;
            }

            // 2. City / State extraction
            const flagMatch = text.match(/(?:🇺🇸|:flag_us:)\s*([^:\n📝]+?)(?=\s*(?::|Seen|📝|\n|$))/i) ||
                              text.match(/([^:\n📝]+,\s*United States)/i);

            if (flagMatch) {
                let rawLoc = flagMatch[1].trim();
                const fullQuery = /United States/i.test(rawLoc) ? rawLoc : `${rawLoc}, United States`;
                checkLocation(fullQuery, pokeInfo);
            } else {
                console.log("[PoGo Monitor] Found US flag, but couldn't parse city:", text.replace(/\n/g, " | "));
            }
        }, 300);
    }

    const observer = new MutationObserver((mutations) => {
        for (const m of mutations) {
            for (const node of m.addedNodes) {
                if (node.nodeType === 1) {
                    if (node.id && node.id.startsWith("chat-messages-")) {
                        processMessage(node);
                    } else if (node.querySelectorAll) {
                        node.querySelectorAll('[id^="chat-messages-"]').forEach(processMessage);
                    }
                }
            }
        }
    });

    observer.observe(document.body, { childList: true, subtree: true });
    const { server, channel } = getServerAndChannel();
    console.log(`[PoGo Monitor v4.0] Active on [${server} / ${channel}] | Radius: ${CONFIG.maxKm} km | Cached: ${geoCache.size} | Fallback: ${CONFIG.webhookUrl ? "Discord Webhook" : "None"}`);
})();