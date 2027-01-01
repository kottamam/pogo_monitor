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
const BLOCKED_RESOURCE_TYPES = new Set(["image", "media", "font"]);
const CHANNEL_STALL_MS = 10 * 60 * 1000;
const GLOBAL_STALL_MS = 30 * 60 * 1000;
const WATCHDOG_POLL_MS = 2 * 60 * 1000;
const CHANNEL_REOPEN_DELAY_MS = 5000;

async function handleMessage(payload, channel, state) {
  if (state.closing) return;
  state.lastMessageAt = new Date().toISOString();
  state.messageCount += 1;
  lastGlobalMessageAt = Date.now();
  watchdogAlerted = false;

  try {
    const isUSChannel = /(?:\bUSA\b|\uD83C\uDDFA\uD83C\uDDF8)/i.test(channel.name);
    const parsed = parseSpawnMessage((payload && payload.text) || "", (payload && payload.emojis) || [], {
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
        try {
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
        } catch (error) {
          console.error("[PoGo DOM] Failed to serialize message node:", error);
        }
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
    startedAt: Date.now(),
    lastMessageAt: null,
    messageCount: 0,
    error: null,
    closing: false,
    reopenTimer: null
  };
  activeTabs.set(channel.id, state);

  try {
    const page = await context.newPage();
    state.page = page;
    await page.route("**/*", (route) => {
      if (BLOCKED_RESOURCE_TYPES.has(route.request().resourceType())) {
        return route.abort();
      }
      return route.continue();
    });

    const handleUnexpectedStop = (reason) => {
      if (state.closing) return;
      scheduleChannelReload(channel.id, reason);
    };
    page.on("close", () => handleUnexpectedStop("closed unexpectedly"));
    page.on("crash", () => handleUnexpectedStop("crashed"));
    await page.exposeFunction("__pogoOnMessage", (payload) =>
      handleMessage(payload, state.channel, state)
    );
    await page.goto(channel.url, { waitUntil: "domcontentloaded", timeout: 45000 });

    if (page.url().includes("/login")) {
      state.status = "login_required";
      state.error = "Redirected to Discord login. Run npm run login.";
      return;
    }
    try {
      await page.waitForSelector('[id^="chat-messages-"]', { timeout: 30000 });
    } catch (error) {
      if (error.name !== "TimeoutError") throw error;
      console.warn(`[Monitor] Message list did not appear for "${channel.name}" within 30 seconds.`);
    }
    await installMessageObserver(page);
    state.status = "active";
    state.startedAt = Date.now();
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
  entry.closing = true;
  if (entry.reopenTimer) clearTimeout(entry.reopenTimer);
  activeTabs.delete(channelId);
  if (entry.page && !entry.page.isClosed()) {
    try {
      await entry.page.close();
    } catch (error) {
      console.error(`[Monitor] Failed to close channel ${channelId}:`, error.message);
    }
  }
}

function scheduleChannelReload(channelId, reason, delay = CHANNEL_REOPEN_DELAY_MS) {
  const entry = activeTabs.get(channelId);
  if (!entry || entry.closing || entry.reopenTimer) return;
  entry.status = "error";
  entry.error = `Tab ${reason}; auto-reopening...`;
  console.warn(
    `[Monitor] Tab for "${entry.channel.name}" ${reason}. Scheduling auto-reopen in ${Math.round(delay / 1000)}s...`
  );
  entry.reopenTimer = setTimeout(() => {
    entry.reopenTimer = null;
    void enqueueChannelReload(channelId).catch((error) => {
      console.error(`[Monitor] Failed to recover channel ${channelId}:`, error.message);
    });
  }, delay);
  entry.reopenTimer.unref();
}

function enqueueChannelReload(channelId) {
  const operation = syncQueue.then(() => reloadChannelTab(channelId));
  syncQueue = operation.catch((error) => {
    console.error(`[Monitor] Channel recovery failed for ${channelId}:`, error.message);
  });
  return operation;
}

async function reloadChannelTab(channelId) {
  const entry = activeTabs.get(channelId);
  if (!entry || !context) return;
  await closeChannelTab(channelId);
  const channel = (getConfig().channels || []).find(
    (item) => item.id === channelId && item.enabled
  );
  if (channel && context) await openChannelTab(channel);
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
  const now = Date.now();
  let activeCount = 0;
  for (const [channelId, state] of activeTabs) {
    if (state.status !== "active") continue;
    activeCount += 1;
    const lastActivity = state.lastMessageAt
      ? new Date(state.lastMessageAt).getTime()
      : state.startedAt;
    if (now - lastActivity > CHANNEL_STALL_MS) {
      scheduleChannelReload(channelId, "silent for 10+ minutes");
    }
  }

  if (
    activeCount > 0 &&
    now - lastGlobalMessageAt > GLOBAL_STALL_MS &&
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
  lastGlobalMessageAt = Date.now();
  watchdogAlerted = false;
  const profileDir = path.join(DATA_DIR, "chrome-profile");
  context = await chromium.launchPersistentContext(profileDir, {
    headless: true,
    viewport: { width: 800, height: 600 },
    args: [
      "--disable-blink-features=AutomationControlled",
      "--disable-gpu",
      "--mute-audio",
      "--disable-extensions",
      "--disable-background-networking",
      "--js-flags=--max-old-space-size=256"
    ]
  });
  await syncChannels();
  watchdogTimer = setInterval(() => {
    void runWatchdogCheck().catch((error) => {
      console.error("[Monitor] Watchdog check failed:", error.message);
    });
  }, WATCHDOG_POLL_MS);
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
