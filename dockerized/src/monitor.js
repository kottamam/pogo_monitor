const path = require("path");
const { chromium } = require("playwright");
const { DATA_DIR, getConfig } = require("./storage");
const { parseSpawnMessage } = require("./parser");
const { evaluateSpawn } = require("./evaluator");
const { sendAlert } = require("./notifier");

let context = null;
let syncQueue = Promise.resolve();
let watchdogTimer = null;
let lastGlobalMessageAt = Date.now();
let watchdogAlerted = false;
const activeTabs = new Map();

async function handleMessage(payload, channel, state) {
  state.lastMessageAt = new Date().toISOString();
  state.messageCount += 1;
  lastGlobalMessageAt = Date.now();
  watchdogAlerted = false;

  try {
    const isUSChannel = /(?:\bUSA\b|\uD83C\uDDFA\uD83C\uDDF8)/i.test(channel.name);
    const parsed = parseSpawnMessage(payload.text || "", payload.emojis || [], {
      assumeUS: isUSChannel
    });
    if (parsed) {
      await evaluateSpawn(parsed, {
        id: channel.id,
        name: channel.name || payload.title || "Discord Channel"
      });
    }
  } catch (error) {
    console.error(`[Monitor] Failed to process a message from ${channel.name}:`, error.message);
  }
}

async function installMessageObserver(page) {
  await page.evaluate(() => {
    const seen = new Set();
    document.querySelectorAll('[id^="chat-messages-"]').forEach((node) => seen.add(node.id));

    function handleMessageNode(node) {
      if (!node.id || seen.has(node.id)) return;
      seen.add(node.id);
      setTimeout(() => {
        if (!node.isConnected) return;
        const clone = node.cloneNode(true);
        const emojis = Array.from(
          node.querySelectorAll('img[src*="cdn.discordapp.com/emojis/"]')
        ).map((image) => ({ alt: image.alt || "", src: image.src || "" }));
        clone.querySelectorAll("img[alt]").forEach((image) => {
          image.replaceWith(document.createTextNode(image.alt));
        });
        window.__pogoOnMessage({
          text: clone.innerText || "",
          emojis,
          title: document.title
        });
      }, 300);
    }

    const observer = new MutationObserver((mutations) => {
      for (const mutation of mutations) {
        for (const node of mutation.addedNodes) {
          if (node.nodeType !== Node.ELEMENT_NODE) continue;
          if (node.id && node.id.startsWith("chat-messages-")) {
            handleMessageNode(node);
          } else if (node.querySelectorAll) {
            node.querySelectorAll('[id^="chat-messages-"]').forEach(handleMessageNode);
          }
        }
      }
    });
    observer.observe(document.body, { childList: true, subtree: true });
  });
}

async function openChannelTab(channel) {
  const state = {
    page: null,
    channel: { ...channel },
    status: "starting",
    lastMessageAt: null,
    messageCount: 0,
    error: null
  };
  activeTabs.set(channel.id, state);

  try {
    const page = await context.newPage();
    state.page = page;
    page.on("close", () => {
      if (state.status === "active") state.status = "stopped";
    });
    page.on("crash", () => {
      state.status = "error";
      state.error = "Discord tab crashed";
    });
    await page.exposeFunction("__pogoOnMessage", (payload) =>
      handleMessage(payload, state.channel, state)
    );
    await page.goto(channel.url, { waitUntil: "domcontentloaded", timeout: 45000 });

    if (page.url().includes("/login")) {
      state.status = "login_required";
      state.error = "Redirected to Discord login. Run npm run login.";
      return;
    }
    await installMessageObserver(page);
    state.status = "active";
  } catch (error) {
    state.status = "error";
    state.error = error.message;
    console.error(`[Monitor] Could not open ${channel.name}:`, error.message);
    if (state.page && !state.page.isClosed()) {
      try {
        await state.page.close();
      } catch (closeError) {
        console.error("[Monitor] Failed to close errored Discord tab:", closeError.message);
      }
    }
  }
}

async function closeChannelTab(channelId) {
  const entry = activeTabs.get(channelId);
  if (!entry) return;
  activeTabs.delete(channelId);
  if (entry.page && !entry.page.isClosed()) {
    try {
      await entry.page.close();
    } catch (error) {
      console.error(`[Monitor] Failed to close channel ${channelId}:`, error.message);
    }
  }
}

async function applyChannelSync() {
  if (!context) return;
  const config = getConfig();
  const desired = new Map(
    (config.channels || []).filter((channel) => channel.enabled).map((channel) => [channel.id, channel])
  );

  for (const [existingId, entry] of activeTabs) {
    const target = desired.get(existingId);
    if (!target || target.url !== entry.channel.url) {
      await closeChannelTab(existingId);
    } else {
      entry.channel = { ...target };
    }
  }

  for (const [id, channel] of desired) {
    if (!activeTabs.has(id)) await openChannelTab(channel);
  }
}

function syncChannels() {
  const operation = syncQueue.then(applyChannelSync);
  syncQueue = operation.catch((error) => {
    console.error("[Monitor] Channel synchronization failed:", error.message);
  });
  return operation;
}

async function runWatchdogCheck() {
  const hasActiveChannel = Array.from(activeTabs.values()).some(
    (tab) => tab.status === "active"
  );
  if (
    hasActiveChannel &&
    Date.now() - lastGlobalMessageAt > 30 * 60 * 1000 &&
    !watchdogAlerted
  ) {
    watchdogAlerted = true;
    const result = await sendAlert({
      title: "[WATCHDOG] PoGo Monitor Stalled",
      body: "No Discord messages received across active channels for 30+ minutes. Check the container or Discord login.",
      priority: 3
    });
    console.warn(`[Monitor] Watchdog notification result: ${result}`);
  }
}

async function startMonitor() {
  if (context) return;
  const profileDir = path.join(DATA_DIR, "chrome-profile");
  context = await chromium.launchPersistentContext(profileDir, {
    headless: true,
    viewport: { width: 1280, height: 800 },
    args: ["--disable-blink-features=AutomationControlled"]
  });
  await syncChannels();
  watchdogTimer = setInterval(() => {
    void runWatchdogCheck().catch((error) => {
      console.error("[Monitor] Watchdog check failed:", error.message);
    });
  }, 5 * 60 * 1000);
  watchdogTimer.unref();
}

function getChannelStatuses() {
  return (getConfig().channels || []).map((channel) => {
    const live = activeTabs.get(channel.id);
    return {
      id: channel.id,
      name: channel.name,
      url: channel.url,
      enabled: channel.enabled,
      status: !channel.enabled ? "disabled" : live ? live.status : "stopped",
      lastMessageAt: live ? live.lastMessageAt : null,
      messageCount: live ? live.messageCount : 0,
      error: live ? live.error : null
    };
  });
}

async function stopMonitor() {
  if (watchdogTimer) clearInterval(watchdogTimer);
  watchdogTimer = null;
  if (!context) return;
  for (const channelId of Array.from(activeTabs.keys())) {
    await closeChannelTab(channelId);
  }
  const browserContext = context;
  context = null;
  await browserContext.close();
}

module.exports = { startMonitor, stopMonitor, syncChannels, getChannelStatuses };
