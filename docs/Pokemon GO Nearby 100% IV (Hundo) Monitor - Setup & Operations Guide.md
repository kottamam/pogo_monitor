# **Pokemon GO Nearby 100% IV (Hundo) Monitor \- Setup & Operations Guide**

**Script Version:** v4.3 (Production Recipe) \| **Environment:** macOS (Chrome \+ Tampermonkey) to Android (ntfy \+ Discord)

## **1\. Overview & System Architecture**

This document captures the complete, verified recipe for monitoring live Pokemon GO Discord channels (such as PokeXperience and Catch 'Em All) for nearby 100% IV spawns and delivering reliable push notifications to an Android device. Only the final working configuration is included. It eliminates street-name false positives, skips already-caught hundos, persists geocoded cities across reloads, keeps personal credentials out of GitHub, and automatically fails over to a private Discord Webhook if the free ntfy.sh daily quota is reached.

### **End-to-End Data Flow**

\[Discord Web Channels in Chrome (macOS)\]  
        \|  
        v  (MutationObserver detects new spawn messages)  
\[Tampermonkey GitHub Loader v1.1\] \---\> Stores LOCAL\_DEFAULTS (Coords, Topic, Webhook)  
        \|  (Pulls latest commit on Cmd+R & checks GitHub every 60 minutes)  
        v  
\[pogo-hundo-monitor.user.js (v4.3 in Private GitHub Repo)\]  
        \|  
        \+--\> 1\. Filter: US spawns only & skip caught hundos  
        \+--\> 2\. Parse: Name, Dex \#, IV, CP, LVL, Size, DSP/Seen, 3-Tier Icon  
        \+--\> 3\. Geocode: Persistent GM\_setValue Cache \-\> Photon API (limit=5, osm\_tag=place)  
        \+--\> 4\. Distance: Haversine check against closest candidate \<= maxKm  
        \+--\> 5\. Ambiguity Control: Skip ignored cities or enforce Verified-Only filter  
        \|  
        v  
\[Notification Router (Modes: default / ntfy / discord)\]  
        \|  
        \+--\> Primary: ntfy.sh JSON API (HTTP 200\) \--------\> \[Android ntfy App (FCM)\]  
        \+--\> Fallback (HTTP 429 / Error): Discord Webhook \-\> \[Private Discord Server\]

### **Technology Stack Summary**

| Component | Tool / Service | Role in Recipe | Limits & Notes |
| :---- | :---- | :---- | :---- |
| **Host Machine** | macOS \+ Google Chrome | Keeps Discord Web channels open 24/7 | Requires sleep prevention & Chrome Memory Saver exemption |
| **Script Engine** | Tampermonkey | Runs monitor script, manages menu controls & storage | Persistent GM\_setValue synced across all Chrome tabs |
| **Version Control** | Private GitHub Repo \+ Loader | Hosts v4.3 code; auto-reloads on updates | Read-only Fine-Grained PAT; secrets stay local |
| **Geocoder** | Photon (Komoot API) | Resolves city/state names to coordinates | 1.5s rate-limited queue; limit=5 & osm\_tag=place |
| **Primary Alerts** | ntfy.sh (Free Tier) | Push notifications via UTF-8 JSON endpoint | 250 messages/day per IP; supports static PNG icons |
| **Fallback Alerts** | Private Discord Webhook | Automatic failover on HTTP 429 or network error | No daily cap (30 msgs/min); rich embeds with thumbnails |

## **2\. Key Features of the Working Recipe (v4.3)**

> * **Dual-Server Parsing:** Supports both PokeXperience and Catch 'Em All message structures, extracting Pokemon name, Pokedex number, IV, CP, Level, Size (XXS-XXL / HXS), and Despawn (DSP) or Seen timer, plus the active Discord Server and Channel name from the tab title.  
> * **Street-Name Prevention & Multi-Candidate Distance Check:** Queries Photon with limit=5, proximity bias (lat and lon), and \&osm\_tag=place so local street names or businesses never trigger false alerts. Evaluates all 5 US results via Haversine distance and alerts on the closest match within maxKm.  
> * **Location Verification & Ambiguity Controls:** Single-state cities are marked Verified; multi-state city names (e.g., Chesterfield, Arnold) are marked Ambiguous with the matched state displayed. Includes an Ignored Ambiguous Cities list and a Verified-Only filter dropdown.  
> * **Persistent Caching & Caught-Hundo Skip List:** Stores geocoded locations (pogo\_geo\_cache\_v5), caught hundos (pogo\_caught\_hundos), and ignored cities (pogo\_ignored\_cities) in Tampermonkey storage so they persist across refreshes and share data across multiple open tabs.  
> * **3-Tier Guaranteed Pokemon Icons:** Always attaches a PNG thumbnail using a fallback chain: (1) Discord CDN custom emoji converted to .png, (2) PokeAPI official artwork via Pokedex number, (3) Static Pokeball PNG.  
> * **Discord-Styled Settings Modal & Footer:** Provides dropdown selectors for Notification Channel (Default / ntfy Only / Discord Only) and Location Filter (All / Verified Only), plus a local timestamp footer on every alert.

## **3\. System, Browser & Android Preparation**

Apply these host and mobile configurations so Chrome tabs stay alive and push alerts reach your lock screen without delay.

### **3.1 Prevent macOS from Sleeping**

If your MacBook sleeps, Chrome pauses Discord WebSockets and monitoring stops. Use either System Settings (for plugged-in operation) or the built-in caffeinate Terminal utility:

> 1. **System Settings (Permanent on Power Adapter):** Go to **System Settings \> Battery \> Options** and turn on **Prevent automatic sleeping on power adapter when the display is off**. Under **System Settings \> Lock Screen**, you can allow the display to dim while the system remains awake.  
> 2. **Terminal caffeinate (Session-Based):** Run one of the following commands in Terminal (press Ctrl \+ C to stop):

\# Prevent idle system sleep while allowing the screen to turn off (recommended)  
caffeinate \-i

\# Prevent both system and display sleep  
caffeinate \-d \-i

\# Keep Mac awake for a fixed duration (e.g., 8 hours \= 28800 seconds)  
caffeinate \-i \-t 28800

### **3.2 Keep Discord Channels Active in Google Chrome**

Chrome's Memory Saver automatically puts inactive background tabs to sleep, halting Tampermonkey on background Discord channels. Exempt Discord with these steps:

> 1. Open Chrome and navigate to chrome://settings/performance (or **Three-dot menu \> Settings \> Performance**).  
> 2. Under the Memory section, find **Always keep these sites active** and click **Add**.  
> 3. Select **Add sites manually**, enter discord.com, and click **Add**.  
> 4. Under **Power**, turn **Energy Saver** OFF while plugged in so background timers are not throttled.  
> 5. **Multi-Tab Tip:** You can open multiple Discord channels in separate tabs at once. Tampermonkey's GM\_setValue automatically shares the geocache and skip lists across all tabs.

### **3.3 Android Phone Setup (Motorola Edge 2024 / Android)**

| App | Required Settings for Lock-Screen Delivery |
| :---- | :---- |
| **ntfy App (Primary)** | 1\. In ntfy: **Settings \> Connection protocol** \> select **Firebase (FCM)**. 2\. In Android: **Settings \> Apps \> ntfy \> Battery** \> set to **Unrestricted**. 3\. Subscribe to your unique private topic name (treat it like a secret password). |
| **Discord App (Fallback)** | 1\. **Desktop Discord:** Go to **Settings \> Notifications \> Push Notification Inactive Timeout** and set to **1 minute**. Keep status Online or Idle (never Do Not Disturb). 2\. **Android Discord:** Enable **Settings \> Notifications \> System notifications**. On your private alerts server, set Notifications to **All Messages** and toggle **Mobile Push Notifications** ON. 3\. **Android OS:** Set **Settings \> Apps \> Discord \> Battery** to **Unrestricted**, enable Background Data, and allow Server Messages notifications. |

## **4\. Notification Backend Setup**

### **4.1 Primary: ntfy.sh Free Tier**

> 1. Install the **ntfy** app on Android from the Google Play Store.  
> 2. Tap **\+** and subscribe to a unique, random topic name (for example, pogo-hundo-alerts-94821).  
> 3. The script posts to ntfy's JSON endpoint so UTF-8 emojis render properly without HTTP header errors. If the 250/day IP limit is hit (HTTP 429), the script automatically routes alerts to Discord.

### **4.2 Fallback: Private Discord Server \+ Webhook**

> 1. In Discord, click **\+ (Add a Server) \> Create My Own \> For me and my friends** and name it (e.g., PoGo Alerts).  
> 2. Create a text channel named \#hundo-alerts and set its Notification Settings to **All Messages**.  
> 3. Click the **Gear (Edit Channel)** icon next to \#hundo-alerts \> **Integrations \> Webhooks \> New Webhook**.  
> 4. Name it Hundo Monitor and click **Copy Webhook URL**. Store this URL only in your local Tampermonkey Loader Script.

## **5\. GitHub Private Repo & Tampermonkey Loader Setup**

This deployment pattern separates secrets from code. Your personal coordinates, ntfy topic, Discord Webhook URL, and GitHub read-only token stay locally inside Tampermonkey's Loader Script, while the main v4.3 monitor script lives cleanly in a private GitHub repository. Reloading Discord (Cmd \+ R) pulls the latest commit immediately, and an hourly timer checks for updates in the background.

### **5.1 Create Private Repo & Fine-Grained Token**

> 1. Create a **Private** GitHub repository (e.g., pogo\_monitor) and commit your v4.3 script as pogo-hundo-monitor.user.js.  
> 2. In GitHub, go to **Settings \> Developer settings \> Personal access tokens \> Fine-grained tokens \> Generate new token**.  
> 3. Under **Repository access**, select **Only select repositories** and pick your private repo.  
> 4. Under **Permissions \> Repository permissions**, set **Contents** to **Read-only**. Generate and copy the github\_pat\_... token.

### **5.2 Install the Tampermonkey Loader Script (v1.1)**

Create a new script in Tampermonkey and paste the Loader below, filling in your GitHub details and LOCAL\_DEFAULTS. When first loaded, click **Always allow domain** if Tampermonkey prompts for GitHub, Photon, ntfy, or Discord.

// \==UserScript==  
// @name         Discord PoGo Monitor (GitHub Loader)  
// @namespace    http\://tampermonkey.net/  
// @version      1.1  
// @match        https\://discord.com/channels/\*  
// @grant        GM\_xmlhttpRequest  
// @grant        GM\_getValue  
// @grant        GM\_setValue  
// @grant        GM\_registerMenuCommand  
// @connect      api.github.com  
// @connect      photon.komoot.io  
// @connect      ntfy.sh  
// @connect      discord.com  
// \==/UserScript==

(function () {  
    'use strict';

    const GITHUB\_USER \= "YOUR\_GITHUB\_USERNAME";  
    const GITHUB\_REPO \= "pogo\_monitor";  
    const FILE\_PATH   \= "pogo-hundo-monitor.user.js";  
    const GITHUB\_PAT  \= "github\_pat\_YOUR\_READ\_ONLY\_TOKEN";  
    const CHECK\_INTERVAL\_MS \= 60 \* 60 \* 1000;

    // Personal defaults stay strictly local in Tampermonkey (never pushed to GitHub)  
    const LOCAL\_DEFAULTS \= {  
        homeLat: 38.8106,  
        homeLon: \-90.6998,  
        maxKm: 200,  
        ntfyTopic: "your-private-ntfy-topic",  
        webhookUrl: "YOUR\_PRIVATE\_DISCORD\_WEBHOOK\_URL",  
        notifyChannel: "default", // "default", "ntfy", or "discord"  
        notifyFilter: "all",      // "all" or "verified"  
        dryRun: false  
    };

    let loadedCode \= "";

    function fetchScript(onSuccess) {  
        GM\_xmlhttpRequest({  
            method: "GET",  
            url: \`https\://api.github.com/repos/$GITHU{B}_{U}SER/${GITHUB\_REPO}/contents/$FIL{E}_{P}ATH?t=${Date.now()}\`,  
            headers: {  
                "Authorization": \`Bearer \${GITHUB\_PAT}\`,  
                "Accept": "application/vnd.github.raw+json"  
            },  
            onload: function (res) {  
                if (res.status \=== 200\) {  
                    onSuccess(res.responseText);  
                } else {  
                    console.error(\`\[PoGo Loader\] GitHub fetch failed (HTTP \${res.status}):\`, res.responseText);  
                }  
            }  
        });  
    }

    fetchScript((code) \=\> {  
        loadedCode \= code;  
        console.log("\[PoGo Loader\] Loaded latest script from GitHub.");  
        eval(code);

        setInterval(() \=\> {  
            fetchScript((latestCode) \=\> {  
                if (latestCode && latestCode \!== loadedCode) {  
                    console.log("\[PoGo Loader\] New version detected on GitHub\! Reloading tab...");  
                    location.reload();  
                }  
            });  
        }, CHECK\_INTERVAL\_MS);  
    });  
})();

### **5.3 Main Monitor Script Configuration Pattern (v4.3 in GitHub)**

Inside pogo-hundo-monitor.user.js on GitHub, the script safely inherits LOCAL\_DEFAULTS from the Loader Script and layers any Tampermonkey menu overrides on top:

const FALLBACK\_DEFAULTS \= {  
    homeLat: 0, homeLon: 0, maxKm: 200,  
    ntfyTopic: "", webhookUrl: "",  
    notifyChannel: "default", notifyFilter: "all", dryRun: false  
};  
const BASE\_DEFAULTS \= (typeof LOCAL\_DEFAULTS \!== "undefined") ? LOCAL\_DEFAULTS : FALLBACK\_DEFAULTS;  
let CONFIG \= { ...FALLBACK\_DEFAULTS, ...BASE\_DEFAULTS, ...GM\_getValue("pogo\_config", {}) };

## **6\. Day-to-Day Operations & Tampermonkey Controls**

Click the Tampermonkey icon in Chrome while on Discord to manage all settings without editing code:

| Menu Command | Function & When to Use |
| :---- | :---- |
| **Notification Settings (Channel & Filter)** | Opens a Discord-themed dropdown modal to switch between Default / ntfy Only / Discord Only and toggle All vs. Verified-Only locations. |
| **Update Settings** | Update Home Lat/Lon, Max Radius (km), ntfy Topic, or Discord Webhook URL on the fly. |
| **Add Caught Hundo(s)** | Quickly append newly caught 100% IV Pokemon (comma-separated) to skip future alerts and save geocoding requests. |
| **View / Edit Caught Hundo List** | Inspect, fix typos, or remove species from your caught-hundo skip list. |
| **Add Ignored Ambiguous City** | Silence noisy multi-state city names (e.g., Arnold, Glendale) when posted without a state. |
| **View / Edit Ignored Cities** | Inspect or edit your ignored ambiguous city list. |
| **Toggle Dry-Run Mode** | Logs matches to DevTools Console only without sending phone alerts (useful when testing changes). |
| **Test Alerts (Active Channel)** | Sends an instant Pikachu test card through your active notification channel to verify end-to-end delivery. |

### **Sample Live Notification Format**

\[Verified\] Tepig (14 km)  
IV: 100.00 (15/15/15) \| CP 649 \| LVL 21 \| Size M  
DSP: 2 minutes ago (0h 5m 25s)  
Location: Chesterfield (14 km)  
Status: Verified location  
Source: Catch 'Em All / \#100-all  
Sent at 01:42:15 PM

## **7\. Verification & Quick Troubleshooting**

Open Chrome DevTools Console (**Cmd \+ Option \+ J**) on your Discord tab and filter by PoGo. Confirm you see \[PoGo Loader\] Loaded latest script from GitHub. followed by \[PoGo Monitor v4.3\] Active on \[...\].

| Symptom | Root Cause | Fix |
| :---- | :---- | :---- |
| NTFY FAILED (HTTP 429\) | ntfy.sh 250/day IP quota reached. | Keep Notification Channel set to **Default** so alerts automatically fall back to Discord Webhook. |
| Discord alerts only appear when phone is unlocked | Discord suppresses mobile push while desktop Chrome is active. | Set Desktop **Push Notification Inactive Timeout** to **1 minute**, stay Online/Idle, and set Android Discord Battery to **Unrestricted**. |
| Alerts stop when Chrome is in the background | Chrome Memory Saver unloaded the tab or macOS went to sleep. | Add discord.com to *Always keep these sites active* in chrome://settings/performance and run caffeinate \-i. |
| ntfy logs HTTP 200 but phone did not buzz | Android Doze mode or rapid-fire notification throttling. | Verify message in ntfy app history; confirm **Firebase (FCM)** is active and ntfy battery is **Unrestricted**. |
| Reset saved menu settings back to Loader defaults | Menu edits saved in pogo\_config override LOCAL\_DEFAULTS. | In Tampermonkey Dashboard \> Loader Script \> **Storage** tab, delete the pogo\_config key. |

