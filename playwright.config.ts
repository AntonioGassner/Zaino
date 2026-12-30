import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "tests",
  globalSetup: "./tests/support/install-browser.ts",
  // Every worker runs its own app and identity provider.
  workers: 3,
  forbidOnly: true,
  use: {
    ...devices["Pixel 7"],
    actionTimeout: 5_000,
    // Phones keep pages for the back button. Playwright turns that off unless told otherwise.
    launchOptions: { ignoreDefaultArgs: ["--disable-back-forward-cache"] },
  },
});
