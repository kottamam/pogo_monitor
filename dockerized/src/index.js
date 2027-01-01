const { loadConfig, loadPhotonCache } = require("./storage");
const { loadLocalCities } = require("./geocoder");
const { startMonitor, stopMonitor } = require("./monitor");
const { startServer } = require("./server");

let server;
let shuttingDown = false;

async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[System] Received ${signal}; shutting down.`);
  try {
    await stopMonitor();
    if (server) {
      await new Promise((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      });
    }
  } catch (error) {
    console.error("[System] Shutdown failed:", error);
    process.exitCode = 1;
  }
}

async function main() {
  loadConfig();
  loadPhotonCache();
  loadLocalCities();
  server = await startServer();
  try {
    await startMonitor();
  } catch (error) {
    console.error("[Monitor] Browser monitor failed to start:", error);
    console.error("[System] Dashboard remains available while the browser issue is resolved.");
  }
  console.log("[System] PoGo Hundo Monitor v5.0 running.");

  process.once("SIGINT", () => void shutdown("SIGINT"));
  process.once("SIGTERM", () => void shutdown("SIGTERM"));
}

main().catch((error) => {
  console.error("[System] Startup failed:", error);
  process.exitCode = 1;
});
