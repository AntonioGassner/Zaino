import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseEnv } from "node:util";
import type { Provider } from "./provider.ts";

const wrangler = "node_modules/wrangler/bin/wrangler.js";

export type App = Awaited<ReturnType<typeof startApp>>;

/** A directory for an app's database, removed when it goes out of scope. */
export function temporaryState() {
  const path = mkdtempSync(join(tmpdir(), "zaino-"));
  return { path, [Symbol.dispose]: () => rmSync(path, { recursive: true, maxRetries: 5 }) };
}

/** Creates the empty local database, as `npm run db:init` does. */
export function initialize(state: string) {
  const { status, stdout, stderr } = spawnSync(
    process.execPath,
    [wrangler, "d1", "migrations", "apply", "zaino", "--local", "--persist-to", state],
    { encoding: "utf8" },
  );
  if (status !== 0) throw new Error(`Initialization failed:\n${stdout}${stderr}`);
}

/**
 * Runs the app as `npm run dev` does, with its own port and state, and stops it when it goes out of scope.
 * Settings come from the committed example. A change to undefined leaves the default in wrangler.jsonc.
 */
export async function startApp(state: string, provider: Provider, changes: NodeJS.Dict<string> = {}) {
  const port = await freePort();
  const settingsFile = join(state, "settings");
  const settings = { ...parseEnv(readFileSync(".dev.vars.example", "utf8")), OIDC_ISSUER: provider.issuer, ...changes };
  const lines = Object.entries(settings).filter(([, value]) => value !== undefined);
  writeFileSync(settingsFile, lines.map(([name, value]) => `${name}=${value}`).join("\n"));

  const child = spawn(
    process.execPath,
    [
      "--env-file=wrangler.env",
      ...[wrangler, "dev", "--port", String(port), "--inspector-port", "0"],
      ...["--persist-to", state, "--env-file", settingsFile],
    ],
    { stdio: ["ignore", "pipe", "pipe"], detached: process.platform !== "win32" },
  );
  const exited = once(child, "exit");
  let log = "";
  const ready = new Promise<void>((resolve, reject) => {
    const read = (chunk: Buffer) => {
      log += chunk;
      if (log.includes("Ready on")) resolve();
    };
    child.stdout.on("data", read);
    child.stderr.on("data", read);
    child.on("exit", () => reject(new Error(`The app stopped:\n${log}`)));
  });
  await ready;

  return {
    url: `http://localhost:${port}`,
    log: () => log,
    async [Symbol.asyncDispose]() {
      // Wrangler runs the app in child processes, which have to stop with it.
      if (process.platform === "win32") spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"]);
      else process.kill(-child.pid!, "SIGTERM");
      await exited;
    },
  };
}

async function freePort() {
  const server = createServer().listen(0, "localhost");
  await once(server, "listening");
  const { port } = server.address() as AddressInfo;
  server.close();
  await once(server, "close");
  return port;
}
