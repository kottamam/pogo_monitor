const path = require("path");
const { randomUUID } = require("crypto");
const express = require("express");
const { getConfig, saveConfig, getSpawnHistory } = require("./storage");
const { syncChannels, getChannelStatuses } = require("./monitor");
const { sendAlert } = require("./notifier");

function asyncRoute(handler) {
  return (request, response, next) => {
    Promise.resolve(handler(request, response, next)).catch(next);
  };
}

function isValidDiscordChannelUrl(value) {
  try {
    const url = new URL(value);
    return (
      url.protocol === "https:" &&
      url.hostname === "discord.com" &&
      /^\/channels\/\d+\/\d+\/?$/.test(url.pathname)
    );
  } catch {
    return false;
  }
}

function startServer() {
  const app = express();
  app.disable("x-powered-by");
  app.use(express.json({ limit: "256kb" }));
  app.use(express.static(path.join(__dirname, "..", "public")));

  app.get("/api/status", (request, response) => {
    response.json({
      uptimeSec: Math.floor(process.uptime()),
      channels: getChannelStatuses(),
      history: getSpawnHistory()
    });
  });

  app.get("/api/config", (request, response) => response.json(getConfig()));
  app.put(
    "/api/config",
    asyncRoute(async (request, response) => {
      const updated = saveConfig(request.body);
      await syncChannels();
      response.json(updated);
    })
  );

  app.post(
    "/api/channels",
    asyncRoute(async (request, response) => {
      const name = typeof request.body.name === "string" ? request.body.name.trim() : "";
      const url = typeof request.body.url === "string" ? request.body.url.trim() : "";
      if (!isValidDiscordChannelUrl(url)) {
        response.status(400).json({ error: "Valid Discord channel URL required" });
        return;
      }

      const config = getConfig();
      if (config.channels.some((channel) => channel.url === url)) {
        response.status(409).json({ error: "This Discord channel is already configured" });
        return;
      }
      const newChannel = {
        id: `ch-${randomUUID()}`,
        name: name || "Discord Channel",
        url,
        enabled: true
      };
      config.channels.push(newChannel);
      saveConfig(config);
      await syncChannels();
      response.status(201).json(newChannel);
    })
  );

  app.patch(
    "/api/channels/:id/toggle",
    asyncRoute(async (request, response) => {
      const config = getConfig();
      const channel = config.channels.find((item) => item.id === request.params.id);
      if (!channel) {
        response.status(404).json({ error: "Channel not found" });
        return;
      }
      channel.enabled = !channel.enabled;
      saveConfig(config);
      await syncChannels();
      response.json(channel);
    })
  );

  app.delete(
    "/api/channels/:id",
    asyncRoute(async (request, response) => {
      const config = getConfig();
      const channels = config.channels.filter((item) => item.id !== request.params.id);
      if (channels.length === config.channels.length) {
        response.status(404).json({ error: "Channel not found" });
        return;
      }
      config.channels = channels;
      saveConfig(config);
      await syncChannels();
      response.json({ ok: true });
    })
  );

  app.post(
    "/api/test-alert",
    asyncRoute(async (request, response) => {
      const result = await sendAlert({
        title: "[TEST] PoGo Hundo Monitor",
        body: "Test notification from the Web Dashboard.",
        iconUrl:
          "https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/other/official-artwork/25.png",
        ambiguous: false,
        priority: 4
      });
      response.json({ result });
    })
  );

  app.use((error, request, response, next) => {
    if (response.headersSent) return next(error);
    if (error instanceof SyntaxError && Object.prototype.hasOwnProperty.call(error, "body")) {
      response.status(400).json({ error: "Request body must be valid JSON" });
      return;
    }
    if (error instanceof TypeError || error instanceof RangeError) {
      response.status(400).json({ error: error.message });
      return;
    }
    console.error("[Dashboard] Request failed:", error);
    response.status(500).json({ error: "Internal server error" });
  });

  const port = Number.parseInt(process.env.PORT || "3000", 10);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new TypeError("PORT must be a valid TCP port");
  }
  const host = process.env.HOST || "0.0.0.0";
  const server = app.listen(port, host);
  server.on("listening", () => {
    console.log(`[Dashboard] Admin UI running at http://localhost:${port}`);
  });
  return new Promise((resolve, reject) => {
    server.once("listening", () => resolve(server));
    server.once("error", reject);
  });
}

module.exports = { startServer };
