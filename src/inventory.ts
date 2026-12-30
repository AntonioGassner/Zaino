import type { Env } from "./env";
import { describeFailure, LoggableFailure } from "./failures";
import { readJpeg } from "./jpeg";
import type { Space } from "./spaces";

export const conditions = ["good", "worn", "broken", "spoiled"] as const;
export type Condition = (typeof conditions)[number];

/** What can differ between pieces of the same kind, so that they are separate items. */
interface Difference {
  /** What sets the pieces apart from similar ones, such as length and elasticity. null when nothing is recorded. */
  distinction: string | null;
  /** null when it is unknown. */
  condition: Condition | null;
}

export interface ItemDetails extends Difference {
  name: string;
  /** How many identical pieces the item stands for. */
  count: number;
  /** The weight of one piece. null when nobody has recorded it. */
  weightGrams: number | null;
  /** Where the pieces that are not lent are. null when it is unknown. */
  location: string | null;
}

/** What someone entered in the item form. */
export interface ItemEntry extends ItemDetails {
  /** Whether the owner has the pieces that are not lent. Otherwise their holder is unknown, as it always is for an association's. */
  heldByOwner: boolean;
  /** A JPEG image, or null when nobody chose one. */
  photo: ArrayBuffer | null;
}

/** Pieces of an item that someone other than its owner has. */
export interface Loan {
  id: string;
  count: number;
  /** null when the holder has no account. */
  holderId: string | null;
  /** The name of the holder. */
  holder: string;
  /** When the loan began, in seconds since 1970. */
  lentAt: number;
  /** The `change` of the form that last changed the loan, or empty when none has. */
  lastChange: string;
}

export interface Item extends ItemDetails {
  id: string;
  /** null while the item has no photo. Keep it on the server, because it can open the photo without signing in. */
  photoKey: string | null;
  /** The name of the last recorded holder of the pieces that are not lent. null when it is unknown. */
  holder: string | null;
  /** The outstanding loans, the oldest first. */
  loans: Loan[];
  /** When someone last confirmed a sighting, in seconds since 1970. null when nobody has. */
  lastCheckedAt: number | null;
  /** The `change` of the form that last changed the item or one of its loans, or empty when none has. */
  lastChange: string;
}

/** What a form that changes a record sends to tell whether the record is still as its sender saw it. */
export interface Change {
  /** The record's `lastChange` when the form was opened. */
  seen: string;
  /** A new identifier, which lets the form be sent twice. */
  change: string;
}

export const longestText = 200;
export const highestCount = 9_999;
export const heaviestGrams = 9_999_999;
const largestPhotoBytes = 10_000_000;

const itemColumns = `id, name, count, weight_grams AS weightGrams, distinction, condition, location,
  (SELECT name FROM people WHERE id = holder_id) AS holder, last_checked_at AS lastCheckedAt, last_change AS lastChange,
  photo_key AS photoKey,
  (SELECT json_group_array(json_object('id', loans.id, 'count', loans.count, 'holderId', holder_id,
      'holder', coalesce(holder_name, people.name), 'lentAt', lent_at, 'lastChange', loans.last_change) ORDER BY lent_at, loans.rowid)
    FROM loans LEFT JOIN people ON people.id = loans.holder_id WHERE item_id = items.id AND returned_at IS NULL) AS loans`;

type ItemRow = Omit<Item, "loans"> & { loans: string };

function readRow<Row extends ItemRow>(row: Row) {
  const loans: Loan[] = JSON.parse(row.loans);
  return { ...row, loans };
}

/** How many pieces of a row of `items` are lent. */
export const lentPieces = "(SELECT coalesce(sum(loans.count), 0) FROM loans WHERE item_id = items.id AND returned_at IS NULL)";

/** The usable content of an item form for this owner, or what its sender needs to correct. */
export async function readItemEntry(owner: Space, form: Record<string, unknown>): Promise<ItemEntry | { problem: string }> {
  const details = readItemDetails(owner, form);
  if ("problem" in details) return details;
  const photo = await readPhoto(form.photo);
  return photo && "problem" in photo ? photo : { ...details, photo };
}

async function readPhoto(field: unknown): Promise<ArrayBuffer | { problem: string } | null> {
  // Browsers send a file without a name or content when nobody chose one, which Workers read as an empty text.
  if (field === undefined || field === "") return null;
  const photo = field instanceof File && field.size <= largestPhotoBytes ? await field.arrayBuffer() : null;
  return photo && readJpeg(new Uint8Array(photo)) ? photo : { problem: "Choose a JPEG photo of up to 10 MB." };
}

function readItemDetails(owner: Space, form: Record<string, unknown>): Omit<ItemEntry, "photo"> | { problem: string } {
  const name = readText(form.name);
  if (!name) return { problem: `Give the item a name of up to ${longestText} characters.` };
  const count = readPieces(form.count);
  if (count === null) return { problem: noPieces };
  const weightGrams = readWholeNumber(form.weight, heaviestGrams);
  if (weightGrams === null && readText(form.weight) !== "") {
    return { problem: `Give the weight in whole grams up to ${heaviestGrams}, or leave it empty if you don't know it.` };
  }
  const difference = readDifference(form);
  if ("problem" in difference) return difference;
  const holder = owner.kind === "personal" ? form.holder : ""; // Only a person can have an item.
  if (holder !== "owner" && holder !== "") return { problem: "Say that you have the item, or that its holder is unknown." };
  const location = readText(form.location);
  if (location === undefined) return { problem: `Describe where the item is in up to ${longestText} characters.` };
  return { name, count, weightGrams, ...difference, heldByOwner: holder === "owner", location: location || null };
}

/** What someone entered to split pieces off an item. */
interface SplitEntry extends Difference, Pick<Change, "seen"> {
  /** The identifier of the item that the pieces become. */
  newId: string;
  pieces: number;
}

/** The usable content of a submitted split form, or what its sender needs to correct. */
export function readSplitEntry(form: Record<string, unknown>): SplitEntry | { problem: string } {
  if (!isNewId(form.id) || typeof form.seen !== "string") return { problem: "Open the item again to split it." };
  const pieces = readPieces(form.pieces);
  if (pieces === null) return { problem: "Give the number of pieces to split off as a whole number." };
  const difference = readDifference(form);
  return "problem" in difference ? difference : { newId: form.id, seen: form.seen, pieces, ...difference };
}

function readDifference(form: Record<string, unknown>): Difference | { problem: string } {
  const distinction = readText(form.distinction);
  if (distinction === undefined) return { problem: `Describe what sets the item apart in up to ${longestText} characters.` };
  const condition = readCondition(form);
  return "problem" in condition ? condition : { distinction: distinction || null, ...condition };
}

/** The usable content of a submitted condition form, or what its sender needs to correct. */
export function readCondition(form: Record<string, unknown>): Pick<Difference, "condition"> | { problem: string } {
  const condition = conditions.find((known) => known === form.condition) ?? null;
  return condition || form.condition === "" ? { condition } : { problem: "Choose one of the listed conditions." };
}

/** undefined when the field is missing or too long. */
export function readText(field: unknown) {
  const text = typeof field === "string" ? field.trim() : undefined;
  return text === undefined || text.length > longestText ? undefined : text;
}

/** null unless the field is a number of pieces that an item can have. */
export const readPieces = (field: unknown) => readWholeNumber(field, highestCount);

export const noPieces = `Give the number of pieces as a whole number from 1 to ${highestCount}.`;

/** null unless the field is a whole number from 1 to `highest`. */
function readWholeNumber(field: unknown, highest: number) {
  const number = typeof field === "string" && /^\s*\d+\s*$/.test(field) ? Number(field) : 0;
  return number >= 1 && number <= highest ? number : null;
}

/** Whether this is an identifier as the forms create them for something new. */
export function isNewId(id: unknown): id is string {
  return typeof id === "string" && /^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/.test(id);
}

export function isChange(form: Record<string, unknown>): form is Record<string, unknown> & Change {
  return typeof form.seen === "string" && isNewId(form.change);
}

export async function listItems(db: D1Database, owner: Space) {
  const { results } = await db
    .prepare(`SELECT ${itemColumns} FROM items WHERE owner_id = ? ORDER BY name COLLATE NOCASE, id`)
    .bind(owner.id)
    .all<ItemRow>();
  return results.map(readRow);
}

export function lentCount({ loans }: Pick<Item, "loans">) {
  return loans.reduce((total, { count }) => total + count, 0);
}

/** How many pieces are not lent. */
export function onHand(item: Item) {
  return item.count - lentCount(item);
}

/** Why the item cannot stand for only this many pieces. null when it can. */
export function countProblem(item: Item, count: number) {
  const lent = lentCount(item);
  return count < lent ? `${lent} ${lent === 1 ? "piece is" : "pieces are"} lent, so the count cannot be lower than that.` : null;
}

/** What the loans of one holder have in common. Two people with an account can have the same name. */
export const holderKey = ({ holderId, holder }: Loan) => holderId ?? `without an account: ${holder}`;

/** The name of the last recorded holder, or how many pieces each one has. null when it is unknown. */
export function holderOf(item: Item) {
  const kept = onHand(item) > 0 ? [{ holder: item.holder, count: onHand(item) }] : [];
  const lent = [...Map.groupBy(item.loans, holderKey).values()].map((loans) => ({ holder: loans[0].holder, count: lentCount({ loans }) }));
  const shares = [...kept, ...lent];
  if (shares.length === 1) return shares[0].holder;
  return shares.map(({ holder, count }) => `${holder ?? "Unknown"}: ${count}`).join(", ");
}

/**
 * Whether the owner can now use the pieces that are not lent. An unknown fact leaves that open, unless the condition
 * already rules it out.
 */
export function availability(item: Item) {
  const { condition, holder, location } = item;
  if (condition === "broken" || condition === "spoiled" || onHand(item) === 0) return "Unavailable";
  return condition && holder && location ? "Available" : "Unknown";
}

/** The known weight of all pieces, and how many pieces have none recorded. */
export function totalWeight(items: Item[]) {
  return {
    knownGrams: items.reduce((total, item) => total + item.count * (item.weightGrams ?? 0), 0),
    missingWeights: items.reduce((total, item) => total + (item.weightGrams === null ? item.count : 0), 0),
  };
}

export function withoutPhoto(items: Item[]) {
  return items.filter(({ photoKey }) => photoKey === null);
}

/** Adding the same identifier again changes nothing, so a form that is sent twice adds one item. */
export async function addItem(env: Env, owner: Space, id: string, entry: ItemEntry) {
  await savePhoto(env, entry.photo, async (photoKey) => {
    const { meta } = await env.DB.prepare(
      `INSERT INTO items (id, owner_id, name, count, weight_grams, distinction, condition, holder_id, location, photo_key)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (id) DO NOTHING`,
    )
      .bind(id, owner.id, ...editableColumns(owner, entry), photoKey)
      .run();
    return meta.changes === 0 ? photoKey : null;
  });
}

/** The values of name, count, weight_grams, distinction, condition, holder_id and location. */
function editableColumns(owner: Space, entry: ItemEntry) {
  const { name, count, weightGrams, distinction, condition, heldByOwner, location } = entry;
  return [name, count, weightGrams, distinction, condition, heldByOwner ? owner.id : null, location];
}

/** null when the item does not exist or belongs to someone else. */
export async function findItem(db: D1Database, owner: Space, id: string) {
  const row = await db.prepare(`SELECT ${itemColumns} FROM items WHERE id = ? AND owner_id = ?`).bind(id, owner.id).first<ItemRow>();
  return row && readRow(row);
}

/** The items with these identifiers in any of the owners' inventories. */
export async function findItems(db: D1Database, owners: Space[], ids: string[]) {
  const { results } = await db
    .prepare(
      `SELECT ${itemColumns}, owner_id AS ownerId FROM items
       WHERE id IN (SELECT value FROM json_each(?)) AND owner_id IN (SELECT value FROM json_each(?))`,
    )
    .bind(JSON.stringify(ids), JSON.stringify(owners.map(({ id }) => id)))
    .all<ItemRow & { ownerId: string }>();
  return results.map(readRow);
}

/** null when `find` finds nothing that the person can see, or something without a photo. */
export async function openPhoto(env: Env, find: () => Promise<Pick<Item, "photoKey"> | null>) {
  let missing: string | undefined;
  for (;;) {
    const gear = await find();
    if (!gear?.photoKey) return null;
    if (gear.photoKey === missing) throw new LoggableFailure("The item's photo is missing from storage");
    const photo = await env.PHOTOS.get(gear.photoKey);
    if (photo) return photo;
    // Someone may have replaced the photo since the item was read, so look for the new one.
    missing = gear.photoKey;
  }
}

/**
 * Keeps the current photo unless the entry has another one, which then replaces it. Returns false and changes nothing
 * if the item has changed since the form was opened, because the form would undo that change.
 */
export async function editItem(env: Env, owner: Space, id: string, entry: ItemEntry, { seen, change }: Change) {
  let isSaved = false;
  await savePhoto(env, entry.photo, async (photoKey) => {
    // One transaction, so that saving twice at once leaves no replaced photo behind.
    const [before, update] = await env.DB.batch<{ photoKey: string | null }>([
      env.DB.prepare("SELECT photo_key AS photoKey FROM items WHERE id = ? AND owner_id = ?").bind(id, owner.id),
      env.DB.prepare(
        `UPDATE items SET name = ?, count = ?, weight_grams = ?, distinction = ?, condition = ?, holder_id = ?, location = ?,
           photo_key = coalesce(?, photo_key), last_change = ?
         WHERE id = ? AND owner_id = ? AND last_change IN (?, ?)`,
        // Sending the form twice finds its own change the second time.
      ).bind(...editableColumns(owner, entry), photoKey, change, id, owner.id, seen, change),
    ]);
    isSaved = update.meta.changes > 0;
    return isSaved ? photoKey && before.results[0].photoKey : photoKey;
  });
  return isSaved;
}

/** Changes the condition of all the item's pieces. Returns false and changes nothing in the same case as `editItem`. */
export async function changeCondition(
  db: D1Database,
  owner: Space,
  id: string,
  condition: Condition | null,
  { seen, change }: Change,
) {
  const { meta } = await db
    .prepare("UPDATE items SET condition = ?, last_change = ? WHERE id = ? AND owner_id = ? AND last_change IN (?, ?)")
    .bind(condition, change, id, owner.id, seen, change)
    .run();
  return meta.changes > 0;
}

/**
 * Records that the item belongs to another association than was recorded, and takes it out of the kits of the wrong one.
 * Returns false and changes nothing in the same case as `editItem`. A form sent twice at once finds the item with either
 * owner.
 */
export async function correctOwner(db: D1Database, owner: Space, id: string, right: Space, { seen, change }: Change) {
  const wrongKits = `owner_id <> (SELECT owner_id FROM items WHERE id = ?1)
    AND id IN (SELECT kit_id FROM kit_items WHERE item_id = ?1)`;
  const [update] = await db.batch([
    db
      .prepare("UPDATE items SET owner_id = ?1, last_change = ?2 WHERE id = ?3 AND owner_id IN (?1, ?4) AND last_change IN (?2, ?5)")
      .bind(right.id, change, id, owner.id, seen),
    db.prepare(`UPDATE kits SET last_change = ?2 WHERE ${wrongKits}`).bind(id, change),
    db.prepare(`DELETE FROM kit_items WHERE item_id = ?1 AND kit_id IN (SELECT id FROM kits WHERE ${wrongKits})`).bind(id),
  ]);
  return update.meta.changes > 0;
}

/**
 * Makes some of the item's pieces an item of their own, in the same kits and with a copy of the photo. It keeps the last
 * checked date, because splitting is not a sighting. Changes nothing if no piece would be left, too few are on hand, the
 * new identifier is taken or the item has changed since the form was opened, so a form that is sent twice splits once.
 */
export async function splitItem(env: Env, owner: Space, id: string, entry: SplitEntry) {
  const photo = await openPhoto(env, () => findItem(env.DB, owner, id));
  await savePhoto(env, photo && (await photo.arrayBuffer()), async (photoKey) => {
    // changes() makes the insert depend on whether the update took the pieces away.
    const [, split] = await env.DB.batch([
      env.DB.prepare(
        `UPDATE items SET count = count - ?1, last_change = ?4
         WHERE id = ?2 AND owner_id = ?3 AND last_change = ?5 AND count > ?1 AND count - ${lentPieces} >= ?1
           AND NOT EXISTS (SELECT 1 FROM items WHERE id = ?4)`,
      ).bind(entry.pieces, id, owner.id, entry.newId, entry.seen),
      env.DB.prepare(
        `INSERT INTO items (id, owner_id, name, count, weight_grams, distinction, condition, holder_id, location,
           last_checked_at, photo_key)
         SELECT ?, owner_id, name, ?, weight_grams, ?, ?, holder_id, location, last_checked_at, ?
         FROM items WHERE id = ? AND changes() = 1`,
      ).bind(entry.newId, entry.pieces, entry.distinction, entry.condition, photoKey, id),
      env.DB.prepare(
        "INSERT INTO kit_items (kit_id, item_id) SELECT kit_id, ? FROM kit_items WHERE item_id = ? AND changes() = 1",
      ).bind(entry.newId, id),
      env.DB.prepare(
        `UPDATE kits SET last_change = ?1
         WHERE changes() > 0 AND id IN (SELECT kit_id FROM kit_items WHERE item_id = ?1)`,
      ).bind(entry.newId),
    ]);
    return split.meta.changes === 0 ? photoKey : null;
  });
}

/**
 * Records that someone has just seen the item and that its details are right. Returns false and changes nothing if the
 * details have changed since they were shown.
 */
export async function confirmSighting(db: D1Database, owner: Space, id: string, seen: string) {
  const { meta } = await db
    .prepare("UPDATE items SET last_checked_at = unixepoch() WHERE id = ? AND owner_id = ? AND last_change = ?")
    .bind(id, owner.id, seen)
    .run();
  return meta.changes > 0;
}

/**
 * Stores the photo, if there is one, under a new key, so a failed save never touches the current one. `saveItem` gets
 * that key and returns the one that no item uses any more.
 */
async function savePhoto(
  env: Env,
  photo: ArrayBuffer | null,
  saveItem: (photoKey: string | null) => Promise<string | null>,
) {
  if (!photo) {
    await saveItem(null);
    return;
  }
  const key = crypto.randomUUID();
  await env.PHOTOS.put(key, photo);
  const unused = await saveItem(key).catch(async (error: unknown) => {
    // The connection can fail after the database has saved the item, which then needs its photo.
    if (!(await env.DB.prepare("SELECT 1 FROM items WHERE photo_key = ?").bind(key).first())) await removePhoto(env, key);
    throw error;
  });
  if (unused) await removePhoto(env, unused);
}

/** The item is saved or refused by now. A photo left behind concerns whoever runs Zaino, not the person saving. */
async function removePhoto(env: Env, key: string) {
  await env.PHOTOS.delete(key).catch((error: Error) => {
    console.error(`A photo that no item uses is still stored: ${describeFailure(error)}`);
  });
}
