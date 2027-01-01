const path = require("path");
const { chromium } = require("playwright");
const { DATA_DIR } = require("./storage");

async function main() {
  const profileDir = path.join(DATA_DIR, "chrome-profile");
  console.log("Opening a browser for Discord login. Close the browser window after signing in.");
  const context = await chromium.launchPersistentContext(profileDir, { headless: false });
  const page = await context.newPage();
  await page.goto("https://discord.com/login");

  const closeContext = async () => {
    if (context.pages().length > 0) {
      await context.close();
    }
  };
  process.once("SIGINT", () => void closeContext().finally(() => process.exit(0)));
  process.once("SIGTERM", () => void closeContext().finally(() => process.exit(0)));
  await new Promise((resolve) => context.on("close", resolve));
}

main().catch((error) => {
  console.error("[Login] Discord login browser failed:", error);
  process.exitCode = 1;
});
