import { countProblem, endPermissions, keptPieces, listItems, plain, readItemDetails, type Item, type ItemDetails } from "./inventory";
import { hash, type Person } from "./sessions";
import { canManage, findSpace, type Space } from "./spaces";

/** What a list can say about an item, and the title of the column that says it. */
export const columns = {
  name: "name",
  count: "count",
  weightGrams: "weight_grams",
  distinction: "distinction",
  condition: "condition",
  location: "location",
} as const satisfies Partial<Record<keyof ItemDetails, string>>;

export type Detail = keyof typeof columns;
export const details = Object.keys(columns) as Detail[]; // Object.keys() only promises texts.

/** A row of a list. null stands for what it leaves empty. */
export type ListedRow = { [D in Detail]: ItemDetails[D] | null } & {
  name: string;
  /** Its number in a spreadsheet, where the first row has the titles. */
  row: number;
};

export interface List {
  rows: ListedRow[];
  /** The titles of the columns that Zaino does not import. */
  leftOut: string[];
}

export const longestList = 500_000; // characters
export const mostRows = 2_000;
const importSeconds = 24 * 60 * 60;

const unreadable = "Zaino cannot read this file. Save the list as a CSV file in UTF-8.";

/** The list in an uploaded file, or what its sender needs to correct. No problem ever quotes the file. */
export async function readListFile(owner: Space, file: unknown): Promise<List | { problem: string }> {
  if (!(file instanceof File)) return { problem: "Choose the file with your list." };
  const text = decode(await file.arrayBuffer());
  return text === null ? { problem: unreadable } : readList(owner, text);
}

/** null when the bytes are not UTF-8. */
function decode(bytes: ArrayBuffer) {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return null; // Decoding fails for no other reason.
  }
}

/** The list in a CSV text, as `readListFile`. */
export function readList(owner: Space, text: string): List | { problem: string } {
  if (text.length > longestList) return { problem: `The list has more than ${longestList} characters. Split it into several files.` };
  const readings = [parseCsv(text, ","), parseCsv(text, ";")]; // Italian spreadsheets write semicolons.
  const reading = readings.find((lines) => lines?.[0].map(plain).includes(columns.name));
  if (!reading) {
    return { problem: readings.includes(null) ? unreadable : "The first row has to hold the titles of the columns, and one of them has to be name." };
  }
  const [titles, ...lines] = reading;
  const names = titles.map(plain);
  const known: string[] = Object.values(columns);
  if (known.some((title) => names.indexOf(title) !== names.lastIndexOf(title))) return { problem: "The first row uses the same title twice." };

  const filled = lines.map((fields, index) => ({ fields, row: index + 2 })).filter(({ fields }) => fields.some((field) => field.trim()));
  if (filled.length === 0) return { problem: "The list has no items." };
  if (filled.length > mostRows) return { problem: `The list has more than ${mostRows} items. Split it into several files.` };
  const read = filled.map(({ fields, row }) => {
    if (fields.length !== titles.length) return { row, problem: "It has more or fewer columns than the first row." };
    return readRow(owner, row, (detail) => fields[names.indexOf(columns[detail])] ?? "");
  });
  const problems = Map.groupBy(read.filter((row) => "problem" in row), ({ problem }) => problem);
  if (problems.size > 0) {
    const describe = ([problem, rows]: [string, { row: number }[]]) => `Row ${rows.map(({ row }) => row).join(", ")}: ${problem}`;
    return { problem: [...problems].map(describe).join(" ") };
  }
  const leftOut = titles.filter((_, index) => !known.includes(names[index]) && filled.some(({ fields }) => fields[index].trim()));
  return { rows: read.flatMap((row) => ("problem" in row ? [] : row)), leftOut: leftOut.map((title) => title.trim() || "a column without a title") };
}

function readRow(owner: Space, row: number, field: (detail: Detail) => string): ListedRow | { row: number; problem: string } {
  const isCounted = field("count").trim() !== "";
  const entry = readItemDetails(owner, {
    ...{ name: field("name"), count: isCounted ? field("count") : "1", weight: field("weightGrams") },
    ...{ distinction: field("distinction"), condition: plain(field("condition")), location: field("location") },
    ...{ holder: "", fill: "", amount: "" },
  });
  if ("problem" in entry) return { row, problem: entry.problem };
  const { name, count, weightGrams, distinction, condition, location } = entry;
  return { row, name, count: isCounted ? count : null, weightGrams, distinction, condition, location };
}

/** The fields of each line. null when the quotes are wrong. */
function parseCsv(text: string, separator: "," | ";") {
  const field = new RegExp(`(?:"([^"]*(?:""[^"]*)*)"|([^"${separator}\\r\\n]*))(${separator}|\\r?\\n|$)`, "y");
  const lines: string[][] = [[]];
  for (;;) {
    const found = field.exec(text);
    if (!found) return null;
    const [, quoted, bare, end] = found;
    lines.at(-1)!.push(quoted?.replaceAll('""', '"') ?? bare); // It starts with a line.
    if (end === "") return lines;
    if (end !== separator) lines.push([]);
  }
}

/** Keeps the list for a day, so that the person can decide on it. Changes nothing in the inventory. */
export async function addImport(db: D1Database, person: Person, space: Space, id: string, list: List) {
  await db.batch([
    db.prepare("DELETE FROM imports WHERE expires_at <= unixepoch()"),
    db
      .prepare(
        `INSERT INTO imports (id, person_id, space_id, list, expires_at) VALUES (?, ?, ?, ?, unixepoch() + ?)
         ON CONFLICT (id) DO NOTHING`,
      )
      .bind(id, person.id, space.id, JSON.stringify(list), importSeconds),
  ]);
}

/** Something that the list and Zaino say differently about an item. `live` is null when Zaino does not know it. */
export interface Difference {
  detail: Detail;
  live: string | number | null;
  listed: string | number;
}

export type PlannedRow = { listed: ListedRow; key: string } & (
  | { group: "new" }
  | { group: "matching"; item: Item; differences: Difference[] }
  /** `candidates` are the items that it may be, and `reason` says why Zaino cannot tell. */
  | { group: "uncertain"; reason: string; candidates: Item[] }
);

/** An import as it would go now. */
export interface OpenImport {
  id: string;
  space: Space;
  rows: PlannedRow[];
  leftOut: string[];
  /** Tells whether the import would still do what someone was shown. */
  version: string;
  /** Tells whether anything in the inventory has changed since. */
  state: string;
}

const inventoryState = "(SELECT json_group_array(id || ' ' || last_change ORDER BY id) FROM items WHERE owner_id = ?1)";

/** null unless it is the person's own import into an inventory that they manage. */
export async function openImport(db: D1Database, person: Person, id: string): Promise<OpenImport | null> {
  const [plan] = await openImports(db, person, [id]);
  return plan ?? null;
}

/** Those of the imports that `openImport` opens. Reads each inventory once. */
export async function openImports(db: D1Database, person: Person, ids: string[]): Promise<OpenImport[]> {
  const { results: drafts } = await db
    .prepare(
      `SELECT id, space_id AS spaceId, list FROM imports
       WHERE id IN (SELECT value FROM json_each(?)) AND person_id = ? AND expires_at > unixepoch()`,
    )
    .bind(JSON.stringify(ids), person.id)
    .all<{ id: string; spaceId: string; list: string }>();
  const plans = [...Map.groupBy(drafts, ({ spaceId }) => spaceId)].map(async ([spaceId, drafts]) => {
    const space = await findSpace(db, person, spaceId);
    if (!space || !canManage(space)) return [];
    const inventory = await readInventory(db, space);
    return Promise.all(drafts.map(({ id, list }) => planImport(id, space, JSON.parse(list), inventory)));
  });
  return (await Promise.all(plans)).flat();
}

/** What imports are compared with. */
async function readInventory(db: D1Database, space: Space) {
  // Read before the items, so that a change in between counts as one.
  const { state } = (await db.prepare(`SELECT ${inventoryState} AS state`).bind(space.id).first<{ state: string }>())!; // Always one row.
  const [items, { results: imported }] = await Promise.all([
    listItems(db, space),
    db.prepare("SELECT row_key AS key, item_id AS itemId FROM imported_rows WHERE space_id = ?").bind(space.id).all<{ key: string; itemId: string }>(),
  ]);
  return { state, items, imported: new Map(imported.map(({ key, itemId }) => [key, itemId])) };
}

async function planImport(id: string, space: Space, { rows: listed, leftOut }: List, inventory: Awaited<ReturnType<typeof readInventory>>) {
  const { state, items, imported } = inventory;
  const rows = planRows(listed, items, imported);
  const shown = rows.map((row) => {
    if (row.group === "new") return row.group;
    if (row.group === "matching") return [row.item.id, row.differences];
    return [row.reason, row.candidates.map(({ id, lastChange }) => [id, lastChange])];
  });
  return { id, space, rows, leftOut, version: await hash(JSON.stringify(shown)), state };
}

/** What makes two pieces of gear surely the same: the name and what sets them apart. */
const identityOf = ({ name, distinction }: Pick<ItemDetails, "name" | "distinction">) => JSON.stringify([name, distinction].map(plain));

/** What a row is remembered by: all that it says and, if the list has the same row several times, how many there are and which one it is. */
function keysOf(listed: ListedRow[]) {
  const contents = listed.map((row) => JSON.stringify(details.map((detail) => plain(String(row[detail] ?? "")))));
  const total = Map.groupBy(contents, (content) => content);
  const seen = new Map<string, number>();
  return contents.map((content) => {
    seen.set(content, (seen.get(content) ?? 0) + 1);
    return JSON.stringify([...JSON.parse(content), seen.get(content), total.get(content)!.length]); // It was counted above.
  });
}

/** The identity of the row that `keysOf` made the key for. */
function identityOfKey(key: string) {
  const values: string[] = JSON.parse(key);
  return identityOf({ name: values[details.indexOf("name")], distinction: values[details.indexOf("distinction")] });
}

/**
 * Finds what each row stands for. `imported` tells the item of each row that was imported before. No item matches two rows,
 * and only gear of this inventory is ever compared.
 */
function planRows(listed: ListedRow[], items: Item[], imported: Map<string, string>): PlannedRow[] {
  const keys = keysOf(listed);
  const rows = listed.map((row, index) => ({ listed: row, identity: identityOf(row), key: keys[index] }));
  const repeats = Map.groupBy(rows, ({ identity }) => identity);
  const isRepeated = (identity: string) => repeats.get(identity)!.length > 1; // Every identity is in there.
  const known = new Map<string, Set<string>>();
  for (const [key, id] of imported) {
    const identity = identityOfKey(key);
    known.set(identity, (known.get(identity) ?? new Set()).add(id));
  }
  const knownOf = (identity: string) => [...(known.get(identity) ?? [])];

  // A row that has changed since is still the same gear if it can be no other row, before or now.
  const claimed = Map.groupBy(rows, ({ key, identity }) => {
    const ids = knownOf(identity);
    return imported.get(key) ?? (ids.length === 1 && !isRepeated(identity) ? ids[0] : undefined);
  });
  const matches = new Map<string, Item>();
  for (const item of items) {
    const claims = claimed.get(item.id) ?? [];
    if (claims.length === 1) matches.set(claims[0].key, item);
  }
  const alike = Map.groupBy(items.filter(({ id }) => !claimed.has(id)), identityOf);
  for (const { key, identity } of rows) {
    const same = alike.get(identity) ?? [];
    if (!known.has(identity) && !isRepeated(identity) && same.length === 1) matches.set(key, same[0]);
  }

  const matched = new Set(matches.values());
  const taken = new Set([...matched].map(identityOf));
  const others = items.filter((item) => !matched.has(item)).map((item) => ({ item, name: plain(item.name), words: wordsOf(item) }));
  return rows.map(({ listed, identity, key }) => {
    const item = matches.get(key);
    if (item) return { listed, key, group: "matching", item, differences: differencesOf(listed, item) };
    const [name, words] = [plain(listed.name), wordsOf(listed)];
    const ids = knownOf(identity);
    const candidates = others
      .filter((other) => ids.includes(other.item.id) || other.name === name || other.words.isSubsetOf(words) || words.isSubsetOf(other.words))
      .map(({ item }) => item);
    const reason = isRepeated(identity)
      ? "The list has more than one row like this."
      : ids.length > 1
        ? "More than one item was imported from rows like this."
        : ids.length === 1
          ? "This row was imported before, but its item is no longer in this inventory or matches another row."
          : taken.has(identity)
            ? "The item like this matches another row."
            : candidates.length > 0
              ? "It may be gear that is already here."
              : null;
    return reason ? { listed, key, group: "uncertain", reason, candidates } : { listed, key, group: "new" };
  });
}

/** The words and numbers, so that "60m" and "60 m" are the same. */
function wordsOf({ name, distinction }: Pick<ItemDetails, "name" | "distinction">) {
  const text = plain(`${name} ${distinction ?? ""}`);
  return new Set(text.match(/[\p{L}\p{M}]+|\p{N}+/gu) ?? [text]);
}

/** Leaves out what the list does not say, because that is no reason to forget what Zaino knows. */
function differencesOf(listed: ListedRow, item: Item): Difference[] {
  return details.flatMap((detail) => {
    const [live, wanted] = [item[detail], listed[detail]];
    return wanted === null || plain(String(live ?? "")) === plain(String(wanted)) ? [] : { detail, live, listed: wanted };
  });
}

/** Ends the person's import without changing anything else. Returns the inventory that it was meant for, or null without one. */
export async function cancelImport(db: D1Database, person: Person, id: string) {
  const ended = await db
    .prepare("DELETE FROM imports WHERE id = ? AND person_id = ? RETURNING space_id AS spaceId")
    .bind(id, person.id)
    .first<{ spaceId: string }>();
  return ended && findSpace(db, person, ended.spaceId);
}

/** What someone decided about a preview. */
export interface Choices {
  /** The `version` of the preview. */
  version: string;
  /** What uncertain rows are: an item, or null for a new one. The others stay out. */
  resolve: { row: number; item: string | null }[];
  /** What the list says that replaces what Zaino knows. */
  replace: { row: number; detail: Detail }[];
}

/** What a submitted preview form says. A choice that means nothing names no row that `decide` would accept. */
export function readChoices(form: Record<string, unknown>): Choices {
  const read = (field: string) =>
    [form[field] ?? []].flat().flatMap((choice) => {
      const [row, chosen] = String(choice).split(" ");
      return choice === "" ? [] : { row: Number(row), chosen };
    });
  return {
    version: String(form.version),
    resolve: Object.entries(form).flatMap(([field, chosen]) => {
      const [, row] = field.match(/^resolve-(\d+)$/) ?? [];
      return row && chosen ? { row: Number(row), item: chosen === "new" ? null : String(chosen) } : [];
    }),
    replace: read("replace[]").map(({ row, chosen }) => ({ row, detail: chosen as Detail /* decide() checks it */ })),
  };
}

/** What becomes of a row. `item` is the one that it stands for, null for a new one and undefined if the row stays out. */
export interface Decision {
  row: PlannedRow;
  item: Item | null | undefined;
  replaced: Difference[];
}

/** What the import does with these choices, or why it cannot do that. */
export function decide({ rows, version }: OpenImport, choices: Choices): { decisions: Decision[] } | { problem: string } {
  if (choices.version !== version) return { problem: importChanged };
  const resolved = new Map(choices.resolve.map(({ row, item }) => [row, item]));
  const replaced = Map.groupBy(choices.replace, ({ row }) => row);
  const decisions = rows.map((row): Decision => {
    if (row.group === "new") return { row, item: null, replaced: [] };
    if (row.group === "matching") {
      const wanted = replaced.get(row.listed.row) ?? [];
      return { row, item: row.item, replaced: row.differences.filter(({ detail }) => wanted.some((choice) => choice.detail === detail)) };
    }
    const chosen = resolved.get(row.listed.row);
    return { row, item: chosen === null ? null : row.candidates.find(({ id }) => id === chosen), replaced: [] };
  });

  const resolutions = decisions.filter(({ row, item }) => row.group === "uncertain" && item !== undefined);
  const items = resolutions.flatMap(({ item }) => item ?? []);
  const isOffered =
    resolutions.length === choices.resolve.length &&
    new Set(items).size === items.length &&
    decisions.flatMap(({ replaced }) => replaced).length === choices.replace.length;
  if (!isOffered) return { problem: "Nothing was imported. Choose only what the preview offers, and each item for one row only." };
  for (const { row, item, replaced } of decisions) {
    const count = replaced.find(({ detail }) => detail === "count")?.listed;
    const problem = item && typeof count === "number" && countProblem(item, count);
    if (problem) return { problem: `Nothing was imported. Row ${row.listed.row}: ${problem}` };
  }
  return { decisions };
}

/** Carries out all decisions and removes the import. Returns a problem and changes nothing if the inventory changed meanwhile. */
export async function applyImport(db: D1Database, { id, space, state }: OpenImport, decisions: Decision[]) {
  const links: { key: string; item: string }[] = [];
  const added: (ListedRow & { id: string; count: number })[] = [];
  const changed: (Partial<Record<Detail, string | number>> & { id: string })[] = [];
  for (const { row, item, replaced } of decisions) {
    if (item === undefined) continue;
    const itemId = item?.id ?? crypto.randomUUID();
    links.push({ key: row.key, item: itemId });
    if (!item) added.push({ ...row.listed, id: itemId, count: row.listed.count ?? 1 });
    if (replaced.length > 0) changed.push({ id: itemId, ...Object.fromEntries(replaced.map(({ detail, listed }) => [detail, listed])) });
  }

  const isApplied = "EXISTS (SELECT 1 FROM imports WHERE imports.id = ?1 AND applied = 1)";
  const [update] = await db.batch([
    // A revoked access has removed the import by now, and a form sent twice has already applied it.
    db.prepare(`UPDATE imports SET applied = 1 WHERE space_id = ?1 AND id = ?2 AND ${inventoryState} = ?3`).bind(space.id, id, state),
    db
      .prepare(
        `INSERT INTO items (id, owner_id, name, count, weight_grams, distinction, condition, location)
         SELECT value ->> 'id', ?2, value ->> 'name', value ->> 'count', value ->> 'weightGrams', value ->> 'distinction',
           value ->> 'condition', value ->> 'location'
         FROM json_each(?3) WHERE ${isApplied}`,
      )
      .bind(id, space.id, JSON.stringify(added)),
    db
      .prepare(
        `UPDATE items SET name = coalesce(value ->> 'name', name), count = coalesce(value ->> 'count', count),
           weight_grams = coalesce(value ->> 'weightGrams', weight_grams), distinction = coalesce(value ->> 'distinction', distinction),
           condition = coalesce(value ->> 'condition', condition), location = coalesce(value ->> 'location', location),
           held_count = ${keptPieces("coalesce(value ->> 'count', items.count)")}, last_change = ?2
         FROM json_each(?3) WHERE items.id = value ->> 'id' AND ${isApplied}`,
      )
      .bind(id, crypto.randomUUID(), JSON.stringify(changed)),
    endPermissions(db, ...changed.map(({ id }) => id)),
    db
      .prepare(
        `INSERT INTO imported_rows (space_id, row_key, item_id) SELECT ?2, value ->> 'key', value ->> 'item'
         FROM json_each(?3) WHERE ${isApplied}
         ON CONFLICT (space_id, row_key) DO UPDATE SET item_id = excluded.item_id`,
      )
      .bind(id, space.id, JSON.stringify(links)),
    db.prepare("DELETE FROM imports WHERE id = ? AND applied = 1").bind(id),
  ]);
  return update.meta.changes > 0 ? null : { problem: importChanged };
}

const importChanged = "Nothing was imported, because the inventory changed after the preview. Look at the preview again and choose again.";
export const importGone = "This import is no longer open. It was applied or cancelled, is older than a day, or you may not make it any more.";
