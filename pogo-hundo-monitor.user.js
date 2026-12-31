// ==UserScript==
// @name         Discord PoGo Nearby Hundo Monitor
// @namespace    http://tampermonkey.net/
// @version      4.3
// @description  Monitors Discord for nearby 100% IV spawns with IV/CP/LVL/Size/DSP stats, timestamp footer, ntfy/Discord routing, Verified-only filter, and 3-tier Pokémon icons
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
    const FALLBACK_DEFAULTS = {
        homeLat: 0,
        homeLon: 0,
        maxKm: 50,
        ntfyTopic: "",
        webhookUrl: "",
        notifyChannel: "default", // "default" (ntfy -> discord), "ntfy", or "discord"
        notifyFilter: "all",      // "all" (verified + ambiguous) or "verified" (verified only)
        dryRun: false
    };

    const BASE_DEFAULTS = (typeof LOCAL_DEFAULTS !== "undefined") ? LOCAL_DEFAULTS : FALLBACK_DEFAULTS;
    let CONFIG = { ...FALLBACK_DEFAULTS, ...BASE_DEFAULTS, ...GM_getValue("pogo_config", {}) };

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
    GM_registerMenuCommand("📡 Notification Settings (Channel & Filter)", () => {
        const existing = document.getElementById("pogo-notify-modal");
        if (existing) existing.remove();

        const overlay = document.createElement("div");
        overlay.id = "pogo-notify-modal";
        Object.assign(overlay.style, {
            position: "fixed", inset: "0", background: "rgba(0, 0, 0, 0.7)",
            display: "flex", alignItems: "center", justifyContent: "center",
            zIndex: "999999", fontFamily: "gg sans, sans-serif"
        });

        const box = document.createElement("div");
        Object.assign(box.style, {
            background: "#313338", color: "#f2f3f5", padding: "20px",
            borderRadius: "8px", width: "340px", boxShadow: "0 8px 24px rgba(0,0,0,0.5)"
        });

        const title = document.createElement("h3");
        title.textContent = "📡 Notification Settings";
        Object.assign(title.style, { margin: "0 0 16px 0", fontSize: "16px" });

        function createSelectField(labelText, options, currentVal) {
            const label = document.createElement("label");
            label.textContent = labelText;
            Object.assign(label.style, {
                display: "block", fontSize: "12px", fontWeight: "700",
                textTransform: "uppercase", color: "#b5bac1", marginBottom: "6px"
            });

            const select = document.createElement("select");
            Object.assign(select.style, {
                width: "100%", padding: "8px 10px", marginBottom: "16px",
                background: "#1e1f22", color: "#f2f3f5", border: "1px solid #4e5058",
                borderRadius: "4px", fontSize: "14px", cursor: "pointer"
            });

            options.forEach(opt => {
                const el = document.createElement("option");
                el.value = opt.value;
                el.textContent = opt.label;
                if (opt.value === currentVal) el.selected = true;
                select.appendChild(el);
            });

            return { label, select };
        }

        const channelField = createSelectField(
            "Notification Channel",
            [
                { value: "default", label: "Default (ntfy primary → Discord fallback)" },
                { value: "ntfy",    label: "ntfy Only" },
                { value: "discord", label: "Discord Only" }
            ],
            (CONFIG.notifyChannel || "default").toLowerCase()
        );

        const filterField = createSelectField(
            "Location Filter",
            [
                { value: "all",      label: "All (Verified + Ambiguous)" },
                { value: "verified", label: "Verified Only (Skip Ambiguous)" }
            ],
            (CONFIG.notifyFilter || "all").toLowerCase()
        );

        const btnRow = document.createElement("div");
        Object.assign(btnRow.style, { display: "flex", justifyContent: "flex-end", gap: "8px", marginTop: "4px" });

        const cancelBtn = document.createElement("button");
        cancelBtn.textContent = "Cancel";
        Object.assign(cancelBtn.style, {
            padding: "8px 14px", background: "transparent", color: "#dbdee1",
            border: "none", borderRadius: "4px", cursor: "pointer"
        });
        cancelBtn.onclick = () => overlay.remove();

        const saveBtn = document.createElement("button");
        saveBtn.textContent = "Save";
        Object.assign(saveBtn.style, {
            padding: "8px 16px", background: "#5865f2", color: "#ffffff",
            border: "none", borderRadius: "4px", cursor: "pointer", fontWeight: "600"
        });
        saveBtn.onclick = () => {
            CONFIG.notifyChannel = channelField.select.value;
            CONFIG.notifyFilter = filterField.select.value;
            GM_setValue("pogo_config", CONFIG);
            console.log(`[PoGo Monitor] Updated settings -> Channel: ${CONFIG.notifyChannel} | Filter: ${CONFIG.notifyFilter}`);
            overlay.remove();
        };

        overlay.onclick = (e) => { if (e.target === overlay) overlay.remove(); };

        btnRow.append(cancelBtn, saveBtn);
        box.append(title, channelField.label, channelField.select, filterField.label, filterField.select, btnRow);
        overlay.appendChild(box);
        document.body.appendChild(overlay);
    });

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

    GM_registerMenuCommand("🔔 Test Alerts (Active Channel)", () => {
        const testIcon = "https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/other/official-artwork/25.png";
        sendPhoneAlert(
            "✅ Pikachu (Test Alert)",
            "💯 100.00 (15/15/15) | ⚔️ CP 649 | ⬆️ LVL 21 | 📏 M\n⏳ DSP: in 25 minutes\n📍 St. Louis (5 km)\n✅ Verified location\n📡 Test / Manual Check",
            testIcon,
            false
        );
        alert(`Test alert triggered using channel: ${CONFIG.notifyChannel || "default"}! Check your phone and DevTools Console.`);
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

    function getFormattedTime() {
        return new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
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

    function extractSpawnStats(text) {
        const stats = {};

        // IV: Catch 'Em All ":iv: 100.00 (15/15/15)" or PokeXperience ":100:" / "💯"
        const ivMatch = text.match(/(?::iv:|IV)\s*([\d.]+(?:\s*\(\d+\/\d+\/\d+\))?)/i);
        if (ivMatch) {
            stats.iv = ivMatch[1].trim();
        } else if (/(?::100:|💯)/.test(text)) {
            stats.iv = "100%";
        }

        // CP: ":cp: 649" or "CP 269"
        const cpMatch = text.match(/(?::cp:|\bCP)\s*(\d+)/i);
        if (cpMatch) stats.cp = cpMatch[1];

        // Level: ":lvl: 21" or "LVL 11"
        const lvlMatch = text.match(/(?::lvl:|\bLVL)\s*([\d.]+)/i);
        if (lvlMatch) stats.lvl = lvlMatch[1];

        // Size: ":size: M" or PokeXperience ":hxs:" / "@HXS" / ":xxl:"
        const sizeMatch = text.match(/(?::size:|\bSIZE)\s*(XXS|XS|S|M|L|XL|XXL)\b/i) ||
                          text.match(/(?:@|:)(H?XXS|H?XS|H?XL|H?XXL)(?::|\b)/i);
        if (sizeMatch) stats.size = sizeMatch[1].toUpperCase();

        // DSP / Seen timer
        const dspMatch = text.match(/(?::dsp:|\bDSP)\s*((?:in\s+)?\d+\s+(?:seconds?|minutes?|hours?)(?:\s+ago)?(?:\s*\([^)]+\))?)/i);
        const seenMatch = text.match(/\bSeen\s+(\d+\s+(?:seconds?|minutes?|hours?)\s+ago)/i);
        if (dspMatch) {
            stats.dsp = `⏳ DSP: ${dspMatch[1].trim()}`;
        } else if (seenMatch) {
            stats.dsp = `👁️ Seen: ${seenMatch[1].trim()}`;
        }

        return stats;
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
        const imgs = Array.from(node.querySelectorAll('img[src*="cdn.discordapp.com/emojis/"]'));
        const pokeImg = imgs.find(img => /^:\d{1,4}:$/.test((img.alt || "").trim()));
        if (pokeImg && pokeImg.src) {
            iconUrl = pokeImg.src.split("?")[0].replace(/\.(webp|gif)$/i, ".png");
        }
        if (!iconUrl && dexNum && dexNum >= 1 && dexNum <= 1025) {
            iconUrl = `https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/other/official-artwork/${dexNum}.png`;
        }
        if (!iconUrl) {
            iconUrl = POKEBALL_FALLBACK_ICON;
        }

        const stats = extractSpawnStats(text);
        return { name, iconUrl, stats };
    }

    // ===== 4. NOTIFICATIONS (Channel Routing + Timestamp Footer) =====
    function sendDiscordFallback(title, body, iconUrl, ambiguous, footerText) {
        if (!CONFIG.webhookUrl) {
            console.warn("[PoGo Monitor] Discord Webhook not configured.");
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
                    color: ambiguous ? 16761095 : 5763719,
                    thumbnail: { url: iconUrl || POKEBALL_FALLBACK_ICON },
                    footer: { text: footerText }
                }]
            }),
            onload: function (res) {
                if (res.status >= 200 && res.status < 300) {
                    console.log(`[PoGo Monitor] ALERT DELIVERED (Discord Webhook): ${title}`);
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
        const mode = (CONFIG.notifyChannel || "default").toLowerCase();
        const footerText = `🕒 Sent at ${getFormattedTime()}`;

        if (CONFIG.dryRun) {
            console.log(`[PoGo Monitor] DRY-RUN ALERT (${mode}): ${title} | ${body.replace(/\n/g, " | ")} | ${footerText}`);
            return;
        }

        if (mode === "discord") {
            sendDiscordFallback(title, body, iconUrl, ambiguous, footerText);
            return;
        }

        GM_xmlhttpRequest({
            method: "POST",
            url: "https://ntfy.sh/",
            headers: { "Content-Type": "application/json" },
            data: JSON.stringify({
                topic: CONFIG.ntfyTopic,
                title: title,
                message: `${body}\n${footerText}`,
                priority: 4,
                icon: iconUrl || POKEBALL_FALLBACK_ICON
            }),
            onload: function (res) {
                if (res.status === 200) {
                    console.log(`[PoGo Monitor] ALERT DELIVERED (ntfy HTTP 200): ${title}`);
                } else if (mode === "default") {
                    console.warn(`[PoGo Monitor] NTFY FAILED (HTTP ${res.status}) -> Falling back to Discord Webhook`);
                    sendDiscordFallback(title, body, iconUrl, ambiguous, footerText);
                } else {
                    console.error(`[PoGo Monitor] NTFY FAILED (HTTP ${res.status}) | Fallback disabled (mode: ntfy)`);
                }
            },
            onerror: function () {
                if (mode === "default") {
                    console.warn("[PoGo Monitor] NTFY NETWORK ERROR -> Falling back to Discord Webhook");
                    sendDiscordFallback(title, body, iconUrl, ambiguous, footerText);
                } else {
                    console.error("[PoGo Monitor] NTFY NETWORK ERROR | Fallback disabled (mode: ntfy)");
                }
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
            const filterMode = (CONFIG.notifyFilter || "all").toLowerCase();
            if (ambiguous && filterMode === "verified") {
                console.log(`[PoGo Monitor] Filtered out ambiguous alert (filter: verified): ${pokeInfo.name} in "${displayLoc}"`);
                return;
            }

            // Build stats lines with emojis + text fallback
            const s = pokeInfo.stats || {};
            const statParts = [];
            if (s.iv)   statParts.push(`💯 ${s.iv}`);
            if (s.cp)   statParts.push(`⚔️ CP ${s.cp}`);
            if (s.lvl)  statParts.push(`⬆️ LVL ${s.lvl}`);
            if (s.size) statParts.push(`📏 ${s.size}`);

            const bodyLines = [];
            if (statParts.length > 0) bodyLines.push(statParts.join(" | "));
            if (s.dsp) bodyLines.push(s.dsp);
            bodyLines.push(`📍 ${displayLoc}${matchedState} (${minDist} km)`);
            bodyLines.push(statusText);
            bodyLines.push(`📡 ${server} / ${channel}`);

            sendPhoneAlert(
                `${icon} ${pokeInfo.name} (${minDist} km)`,
                bodyLines.join("\n"),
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

            // 1. Raw coordinates (always verified)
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
    console.log(`[PoGo Monitor v4.3] Active on [${server} / ${channel}] | Radius: ${CONFIG.maxKm} km | Channel: ${CONFIG.notifyChannel} | Filter: ${CONFIG.notifyFilter} | Cached: ${geoCache.size}`);
})();