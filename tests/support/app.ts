import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { exampleSettings, type Provider } from "./provider.ts";

export type App = Awaited<ReturnType<typeof startApp>>;

/** A directory for an app's database, removed when it goes out of scope. */
export function temporaryState() {
  const path = mkdtempSync(join(tmpdir(), "zaino-"));
  return { path, [Symbol.dispose]: () => rmSync(path, { recursive: true, maxRetries: 5 }) };
}

/** Creates the empty local database with `npm run db:init`. */
export function initialize(state: string, ...options: string[]) {
  const { status, output } = runScript("db:init", state, ...options);
  if (status !== 0) throw new Error(`Initialization failed:\n${output}`);
}

/** Runs one of the npm scripts that work on the local database and photos. */
export function runScript(name: StateScript, state: string, ...options: string[]) {
  return run(name, "--persist-to", state, ...options);
}

type StateScript = "db:init" | "space:add" | "supply:permit" | "backup:save" | "backup:restore";

/** Makes the two keys of backups with `npm run backup:keys`. */
export function makeKeys(saveKey: string, unlockKey: string) {
  return run("backup:keys", saveKey, unlockKey);
}

function run(script: StateScript | "backup:keys", ...options: string[]) {
  const { status, stdout, stderr } = spawnSync(process.execPath, ["--run", script, "--", ...options], { encoding: "utf8" });
  return { status, output: stdout + stderr };
}

/** As `runScript`, but without holding up what the test does meanwhile. */
export async function startScript(name: StateScript, state: string, ...options: string[]) {
  const child = spawn(process.execPath, ["--run", name, "--", "--persist-to", state, ...options]);
  let output = "";
  for (const stream of [child.stdout, child.stderr]) stream.on("data", (chunk: Buffer) => (output += chunk));
  const [status]: (number | null)[] = await once(child, "close");
  return { status, output };
}

/**
 * Runs the app with `npm run dev`, its own port and its own state, and stops it when it goes out of scope.
 * Settings come from the committed example. A change to undefined leaves the default in wrangler.jsonc.
 */
export async function startApp(state: string, provider: Provider, changes: NodeJS.Dict<string> = {}) {
  const port = await freePort();
  const settingsFile = join(state, "settings");
  const settings = { ...exampleSettings, OIDC_ISSUER: provider.issuer, ...changes };
  const lines = Object.entries(settings).filter(([, value]) => value !== undefined);
  writeFileSync(settingsFile, lines.map(([name, value]) => `${name}=${value}`).join("\n"));

  const child = spawn(
    process.execPath,
    [
      ...["--run", "dev", "--", "--port", String(port), "--inspector-port", "0"],
      ...["--persist-to", state, "--env-file", settingsFile],
    ],
    { stdio: ["ignore", "pipe", "pipe"], detached: process.platform !== "win32" },
  );
  const exited = once(child, "exit");
  // Wrangler runs the app in child processes, which have to stop with it.
  const stop = () => {
    if (process.platform === "win32") spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"]);
    else process.kill(-child.pid!, "SIGTERM");
  };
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
  // Stopping it makes `ready` fail with the log, before the test's own 30 seconds run out.
  const limit = setTimeout(stop, 20_000);
  await ready.finally(() => clearTimeout(limit));

  return {
    url: `http://localhost:${port}`,
    log: () => log,
    state,
    async [Symbol.asyncDispose]() {
      stop();
      await exited;
    },
  };
}

type Store = "d1/miniflare-D1DatabaseObject" | "r2/miniflare-R2BucketObject";

function openStore(app: Pick<App, "state">, store: Store) {
  const directory = join(app.state, "v3", store);
  const file = readdirSync(directory).find((name) => /^[\da-f]{64}\.sqlite$/.test(name))!;
  return new DatabaseSync(join(directory, file));
}

/** Changes the local database, or the index of the photo bucket, while the app runs. */
export function alter(app: Pick<App, "state">, store: Store, sql: string) {
  const database = openStore(app, store);
  database.exec(sql);
  database.close();
}

/** Reads the local database while the app runs. */
export function readRows(app: Pick<App, "state">, sql: string) {
  const database = openStore(app, "d1/miniflare-D1DatabaseObject");
  const rows = database.prepare(sql).all();
  database.close();
  return rows;
}

/** How many photos are in the bucket, whether or not an item uses them. */
export function storedPhotos(app: Pick<App, "state">) {
  return readdirSync(join(app.state, "v3/r2/zaino-photos/blobs")).length;
}

async function freePort() {
  const server = createServer().listen(0, "localhost");
  await once(server, "listening");
  const { port } = server.address() as AddressInfo;
  server.close();
  await once(server, "close");
  return port;
}
