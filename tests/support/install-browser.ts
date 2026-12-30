import { execFileSync } from "node:child_process";

/** Downloads the test browser on the first run and does nothing on later ones. */
export default function installBrowser() {
  execFileSync(process.execPath, ["node_modules/@playwright/test/cli.js", "install", "--only-shell", "chromium"], {
    stdio: "inherit",
  });
}
