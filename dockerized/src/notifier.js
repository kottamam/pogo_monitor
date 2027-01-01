const { getConfig } = require("./storage");
const { POKEBALL_FALLBACK_ICON } = require("./parser");

function getFormattedTime() {
  return new Date().toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit"
  });
}

async function sendDiscordWebhook({ title, body, iconUrl, ambiguous, footerText }) {
  const webhookUrl = getConfig().notifications.webhookUrl;
  if (!webhookUrl) return "discord_not_configured";

  try {
    const response = await fetch(webhookUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        embeds: [
          {
            title,
            description: body,
            color: ambiguous ? 16761095 : 5763719,
            thumbnail: { url: iconUrl || POKEBALL_FALLBACK_ICON },
            footer: { text: footerText }
          }
        ]
      }),
      signal: AbortSignal.timeout(15000)
    });
    return response.ok ? "discord_ok" : `discord_http_${response.status}`;
  } catch (error) {
    console.error("[Notifier] Discord webhook failed:", error.message);
    return "discord_network_error";
  }
}

async function sendAlert({ title, body, iconUrl, ambiguous = false, priority = 4 }) {
  const config = getConfig();
  const mode = (config.notifications.channel || "default").toLowerCase();
  const footerText = `Sent at ${getFormattedTime()}`;

  if (config.notifications.dryRun) {
    console.log(`[Notifier] DRY-RUN (${mode}): ${title}`);
    return "dry_run";
  }
  if (mode === "discord") {
    return sendDiscordWebhook({ title, body, iconUrl, ambiguous, footerText });
  }

  if (config.notifications.ntfyTopic) {
    try {
      const response = await fetch("https://ntfy.sh/", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          topic: config.notifications.ntfyTopic,
          title,
          message: `${body}\n${footerText}`,
          priority,
          icon: iconUrl || POKEBALL_FALLBACK_ICON
        }),
        signal: AbortSignal.timeout(15000)
      });
      if (response.ok) return "ntfy_ok";
      console.warn(`[Notifier] ntfy failed (HTTP ${response.status}).`);
      if (response.status !== 429 && mode === "ntfy") return `ntfy_http_${response.status}`;
    } catch (error) {
      console.warn("[Notifier] ntfy network error:", error.message);
      if (mode === "ntfy") return "ntfy_network_error";
    }
  } else if (mode === "ntfy") {
    return "ntfy_not_configured";
  }

  const fallback = await sendDiscordWebhook({ title, body, iconUrl, ambiguous, footerText });
  return fallback === "discord_not_configured" ? "ntfy_failed_discord_not_configured" : fallback;
}

module.exports = { sendAlert };
