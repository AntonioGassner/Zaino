import type { D1Database, R2Bucket } from "@cloudflare/workers-types";
import { createPrivateKey, createPublicKey, randomUUID, type KeyObject } from "node:crypto";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { parseArgs } from "node:util";
import { getPlatformProxy } from "wrangler";
import { CannotOpen, createKeys, open, Refusal, seal } from "./sealed-file.ts";

/**
 * Tables that stay out of every backup. The first three would let someone act as another person, and the last holds lists that
 * nobody has decided on yet.
 */
const leftOut = ["sessions", "agents", "agent_requests", "imports"];

/** The first part of a backup. The photos of its items follow in the order of the items. */
interface Records {
  /** The migrations that made the database, because the rows only fit into the same tables. */
  migrations: string[];
  /** The rows of each table in the order in which they were added, which some lists show. */
  tables: Record<string, Record<string, unknown>[]>;
}

/** The local database and photos, as `npm run dev` uses them. */
async function openStorage(persistTo = ".wrangler/state") {
  const { env, dispose } = await getPlatformProxy<{ DB: D1Database; PHOTOS: R2Bucket }>({
    persist: { path: join(persistTo, "v3") },
    remoteBindings: false,
    envFiles: [],
  });
  return { ...env, [Symbol.asyncDispose]: dispose };
}

/** Every column of the tables that belong in a backup. The other tables are those above and the ones of D1 and SQLite. */
const backedUpColumns = `SELECT tables.name AS "table", columns.name FROM sqlite_master AS tables JOIN pragma_table_info(tables.name) AS columns
  WHERE tables.type = 'table' AND tables.name NOT IN ('d1_migrations', '${leftOut.join("', '")}')
    AND tables.name NOT GLOB 'sqlite_*' AND tables.name NOT GLOB '_cf_*'
  ORDER BY tables.name, cid`;

interface Column {
  table: string;
  name: string;
}

/** The tables with the names of their columns. */
const byTable = (columns: Column[]) =>
  new Map([...Map.groupBy(columns, ({ table }) => table)].map(([table, found]) => [table, found.map(({ name }) => name)]));

/** The tables that belong in a backup with the columns of each, and the migrations that made them. */
async function readSchema(db: D1Database) {
  if (!(await db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'd1_migrations'").first())) {
    throw new Refusal("There is no Zaino database here. Check --persist-to, or create the database with npm run db:init.");
  }
  const migrations = await db.prepare("SELECT name FROM d1_migrations ORDER BY id").all<{ name: string }>();
  const columns = await db.prepare(backedUpColumns).all<Column>();
  return { tables: byTable(columns.results), migrations: migrations.results.map(({ name }) => name) };
}

/** The tables of an empty copy with these migrations, into which a backup has to fit. */
function tablesOfEmptyCopy(migrations: string[]) {
  using db = new DatabaseSync(":memory:");
  for (const name of migrations) db.exec(readFileSync(join(import.meta.dirname, "../migrations", name), "utf8"));
  return byTable(db.prepare(backedUpColumns).all() as unknown as Column[]); // The query selects these two names, which are never empty.
}

/** Whether the backup has these tables and no others, and every row has all the columns of its table and no others. */
function fits(records: Records, tables: Map<string, string[]>) {
  const hasExactly = (found: object, names: string[]) =>
    Object.keys(found).length === names.length && names.every((name) => Object.hasOwn(found, name));
  return (
    hasExactly(records.tables, [...tables.keys()]) &&
    [...tables].every(([table, columns]) => records.tables[table].every((row) => hasExactly(row, columns)))
  );
}

const photosOf = ({ tables }: Records) => tables.items.filter(({ photo_key }) => photo_key !== null);

async function* readBackup({ DB: db, PHOTOS: photos }: { DB: D1Database; PHOTOS: R2Bucket }) {
  const schema = await readSchema(db);
  const tables = [...schema.tables.keys()];
  // One transaction, so that the records fit together while people use the app.
  const contents = await db.batch<Record<string, unknown>>(tables.map((table) => db.prepare(`SELECT * FROM ${table} ORDER BY rowid`)));
  const records: Records = { migrations: schema.migrations, tables: Object.fromEntries(tables.map((table, index) => [table, contents[index].results])) };
  if (!fits(records, tablesOfEmptyCopy(records.migrations))) {
    throw new Refusal(
      "Nothing was saved, because this database does not have exactly the tables and columns that Zaino restores. Undo what was changed in its tables by hand.",
    );
  }
  yield Buffer.from(JSON.stringify(records));
  for (const { id, photo_key } of photosOf(records)) {
    const photo = await photos.get(String(photo_key));
    if (!photo) {
      throw new Refusal(`Nothing was saved, because the photo of /items/${id} is missing. If someone has just replaced it, try again.`);
    }
    yield Buffer.from(await photo.arrayBuffer());
  }
}

async function restore(backup: string, unlockKey: KeyObject, persistTo?: string) {
  // The whole file has to be right before anything is written.
  let first: Buffer | undefined;
  for (const part of open(backup, unlockKey)) first ??= part;
  const records: Records = JSON.parse(String(first));

  await using storage = await openStorage(persistTo);
  const { DB: db, PHOTOS: photos } = storage;
  const { tables, migrations } = await readSchema(db);
  if (migrations.join() !== records.migrations.join()) {
    throw new Refusal(
      `Nothing was restored, because the backup has another version of the database, up to ${records.migrations.at(-1)}. Restore it with the version of Zaino that saved it.`,
    );
  }
  if (!fits(records, tables)) {
    throw new Refusal(
      "Nothing was restored, because the backup does not have exactly the tables and columns that Zaino restores. Use another backup.",
    );
  }
  const found = await db.batch([...tables.keys()].map((table) => db.prepare(`SELECT 1 FROM ${table} LIMIT 1`)));
  if (found.some(({ results }) => results.length > 0)) {
    throw new Refusal("Nothing was restored, because this copy already has records. Restore into a new, empty one.");
  }

  // New keys, so that undoing this restore never takes the photos of another one into the same copy.
  const keys = photosOf(records).map((item) => (item.photo_key = randomUUID()));
  const stored: string[] = [];
  try {
    for (const photo of open(backup, unlockKey).drop(1)) {
      const key = keys[stored.length];
      stored.push(key);
      await photos.put(key, photo);
    }
    await db.batch([db.prepare("PRAGMA defer_foreign_keys = on"), ...insertions(db, records, tables)]);
  } catch (error) {
    // The connection can fail after the database has added the records, which then need their photos.
    const inUse = db.prepare("SELECT 1 FROM items WHERE photo_key IN (SELECT value FROM json_each(?))").bind(JSON.stringify(stored));
    if (!(await inUse.first())) for (const key of stored) await photos.delete(key);
    throw error;
  }
}

/** The database takes texts of up to 2 MB, so each statement adds only some of the rows. */
const rowsAtOnce = 100;

/** The names in the statements are those of this database, and never those in the backup. */
function insertions(db: D1Database, records: Records, tables: Map<string, string[]>) {
  return [...tables].flatMap(([table, columns]) => {
    const rows = records.tables[table];
    return Array.from({ length: Math.ceil(rows.length / rowsAtOnce) }, (_, index) =>
      db
        .prepare(
          `INSERT INTO ${table} (${columns.join(", ")})
           SELECT ${columns.map((column) => `value ->> '${column}'`).join(", ")} FROM json_each(?) ORDER BY key`,
        )
        .bind(JSON.stringify(rows.slice(index * rowsAtOnce, (index + 1) * rowsAtOnce))),
    );
  });
}

function readKey(path: string, kind: "save" | "unlock") {
  const text = readFileSync(path, "utf8");
  try {
    const key = kind === "save" ? createPublicKey(text) : createPrivateKey(text);
    // Node also makes a public key from a private one, so an unlock key would pass for a save key.
    if (key.asymmetricKeyType === "x25519" && (kind === "unlock" || !text.includes("PRIVATE KEY"))) return key;
  } catch {
    // The error says no more than the refusal below.
  }
  throw new Refusal(`Nothing was done, because ${path} is not ${kind === "save" ? "a save key" : "an unlock key"}.`);
}

const usage = `Usage: npm run backup:keys -- <new save key> <new unlock key>
       npm run backup:save -- [--persist-to <directory>] <save key> <new backup>
       npm run backup:restore -- [--persist-to <directory>] <unlock key> <backup>`;

async function run() {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { "persist-to": { type: "string" } } });
  const [command, first, second, ...rest] = positionals;
  const persistTo = values["persist-to"];
  if (!first || !second || rest.length > 0) throw new Refusal(usage);
  if (command === "keys") {
    const { saveKey, unlockKey } = createKeys();
    // The unlock key comes first, so that nobody can save with a key whose other half was never written.
    writeFileSync(second, unlockKey, { flag: "wx", mode: 0o600 });
    try {
      writeFileSync(first, saveKey, { flag: "wx", mode: 0o600 });
    } catch (error) {
      rmSync(second); // Beside an older save key it would look like the one that opens its backups.
      throw error;
    }
    return `Whoever has ${first} can save backups. Only ${second} opens and restores them, so keep it apart. Nobody can replace it.`;
  }
  if (command === "save") {
    const saveKey = readKey(first, "save");
    await using storage = await openStorage(persistTo);
    await seal(second, saveKey, readBackup(storage));
    return `Saved ${second}. Only the unlock key opens it.`;
  }
  await restore(second, readKey(first, "unlock"), persistTo);
  return "Restored. Everyone has the access that they had when the backup was saved, and has to sign in and connect their agents again.";
}

try {
  console.log(await run());
} catch (error) {
  if (error instanceof CannotOpen) {
    console.error("Nothing was restored. The backup is damaged, or this is not the key that unlocks it.");
  } else if (error instanceof Refusal || (error instanceof Error && "syscall" in error)) {
    console.error(error.message); // Failures of the file system name only the path.
  } else {
    throw error;
  }
  process.exitCode = 1;
}
