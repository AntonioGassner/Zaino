import type { Env } from "./env";
import { describeFailure, LoggableFailure } from "./failures";
import { readJpeg } from "./jpeg";
import type { Space } from "./spaces";

export const conditions = ["good", "worn", "broken", "spoiled"] as const;
export type Condition = (typeof conditions)[number];

export const fills = ["full", "partial"] as const;
export const amountBases = ["measured", "estimated"] as const;

/** What is left of something that gets used up. All of these are null for other gear. */
export interface Supply {
  fill: (typeof fills)[number] | null;
  /** What is left in one piece. null when nobody has recorded it. */
  amountGrams: number | null;
  /** Whether that is an estimate. null while there is no amount. */
  amountBasis: (typeof amountBases)[number] | null;
}

/** For gear that is not a supply. */
export const noSupply: Supply = { fill: null, amountGrams: null, amountBasis: null };

/** The columns of `items` that hold a `Supply`. */
export const supplyColumns = "fill, amount_grams AS amountGrams, amount_basis AS amountBasis";

/** What can differ between pieces of the same kind, so that they are separate items. */
interface Difference extends Supply {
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
  /** Where the pieces on hand are. null when it is unknown. */
  location: string | null;
}

/** What someone entered in the item form. */
export interface ItemEntry extends ItemDetails {
  /**
   * Whether the owner has all the pieces on hand. Otherwise their holder is unknown, as it always is for an association's.
   * null keeps what is recorded, which is unknown for a new item.
   */
  heldByOwner: boolean | null;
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

/** Pieces of an item that are in a stash. */
export interface StoredPieces {
  /** The identifier of their deposit. */
  id: string;
  stash: string;
  count: number;
  /** The name of the last recorded holder before the deposit. null when it was unknown. */
  lastHolder: string | null;
}

/** Pieces of an item that someone took out of a stash. */
export interface Withdrawal {
  stash: string;
  count: number;
  taker: string;
  /** In seconds since 1970. */
  takenAt: number;
  depositor: string;
  recorder: string;
  /** The day of the deposit, such as 2026-03-05. */
  depositedOn: string;
}

export interface Item extends ItemDetails {
  id: string;
  /** null while the item has no photo. Keep it on the server, because it can open the photo without signing in. */
  photoKey: string | null;
  /** How many of the pieces on hand their owner has. The holder of the others is unknown. Always 0 for an association's. */
  heldCount: number;
  /** The name of whoever has these pieces, or would have the next one while none are on hand. null when that is unknown. */
  holder: string | null;
  /** The outstanding loans, the oldest first. */
  loans: Loan[];
  /** What is in stashes, the oldest deposit first. */
  stored: StoredPieces[];
  /** What was taken out of stashes, the latest first. */
  withdrawals: Withdrawal[];
  /** When someone last confirmed a sighting, in seconds since 1970. null when nobody has. */
  lastCheckedAt: number | null;
  /** The `change` of the form that last changed the item, its loans or its deposits, or empty when none has. */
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

/** How many pieces of a row of `items` are lent or in a stash. */
export const awayPieces = `((SELECT coalesce(sum(loans.count), 0) FROM loans WHERE item_id = items.id AND returned_at IS NULL)
  + (SELECT coalesce(sum(deposits.count), 0) FROM deposits WHERE item_id = items.id))`;

/**
 * Whether the owner of a row of `items` is known to have whatever is on hand. While nothing is, this depends on whether they
 * had all the pieces that are away now.
 */
const hasAllOnHand = `(held_count = items.count - ${awayPieces} AND (held_count > 0 OR ${awayPieces} =
  (SELECT coalesce(sum(loans.held_count), 0) FROM loans WHERE item_id = items.id AND returned_at IS NULL)
  + (SELECT coalesce(sum(deposits.held_count), 0) FROM deposits WHERE item_id = items.id)))`;

const itemColumns = `id, name, count, weight_grams AS weightGrams, distinction, condition, location, ${supplyColumns},
  held_count AS heldCount, (SELECT name FROM people WHERE id = owner_id AND (held_count > 0 OR ${hasAllOnHand})) AS holder,
  last_checked_at AS lastCheckedAt, last_change AS lastChange, photo_key AS photoKey,
  (SELECT json_group_array(json_object('id', loans.id, 'count', loans.count, 'holderId', holder_id,
      'holder', coalesce(holder_name, people.name), 'lentAt', lent_at, 'lastChange', loans.last_change) ORDER BY lent_at, loans.rowid)
    FROM loans LEFT JOIN people ON people.id = loans.holder_id WHERE item_id = items.id AND returned_at IS NULL) AS loans,
  (SELECT json_group_array(json_object('id', deposits.id, 'stash', spaces.name, 'count', deposits.count,
      'lastHolder', coalesce(last_holder_name, people.name)) ORDER BY deposited_on, deposits.rowid)
    FROM deposits JOIN spaces ON spaces.id = stash_id LEFT JOIN people ON people.id = last_holder_id
    WHERE item_id = items.id AND deposits.count > 0) AS stored,
  (SELECT json_group_array(json_object('stash', spaces.name, 'count', withdrawals.count, 'taker', taker.name, 'takenAt', taken_at,
      'depositor', coalesce(depositor_name, depositor.name), 'recorder', recorder.name, 'depositedOn', deposited_on)
      ORDER BY taken_at DESC, withdrawals.rowid DESC)
    FROM withdrawals JOIN deposits ON deposits.id = deposit_id JOIN spaces ON spaces.id = stash_id
    JOIN people AS taker ON taker.id = taker_id JOIN people AS recorder ON recorder.id = recorder_id
    LEFT JOIN people AS depositor ON depositor.id = depositor_id
    WHERE item_id = items.id) AS withdrawals`;

type Lists = Pick<Item, "loans" | "stored" | "withdrawals">;
type ItemRow = Omit<Item, keyof Lists> & Record<keyof Lists, string>;

function readRow<Row extends ItemRow>(row: Row) {
  const lists: Lists = { loans: JSON.parse(row.loans), stored: JSON.parse(row.stored), withdrawals: JSON.parse(row.withdrawals) };
  return { ...row, ...lists };
}

/**
 * The held_count of a row of `items` when its count becomes `newCount` and nobody says who has the pieces. An owner who has
 * all of those on hand still has all, and otherwise the pieces whose holder is unknown go first.
 */
export const keptPieces = (newCount: string) => `CASE WHEN ${hasAllOnHand}
  THEN ${newCount} - ${awayPieces} ELSE min(held_count, ${newCount} - ${awayPieces}) END`;

/** Ends the permissions to deposit more of an item's pieces than are on hand now, so that they do not come back with the pieces. */
export function endPermissions(db: D1Database, ...itemIds: string[]) {
  return db
    .prepare(
      `DELETE FROM deposit_permissions
       WHERE item_id IN (SELECT value FROM json_each(?)) AND loan_id IS NULL
         AND count > (SELECT items.count - ${awayPieces} FROM items WHERE items.id = deposit_permissions.item_id)`,
    )
    .bind(JSON.stringify(itemIds));
}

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

/** The usable content of an item form without its photo, or what its sender needs to correct. */
export function readItemDetails(owner: Space, form: Record<string, unknown>): Omit<ItemEntry, "photo"> | { problem: string } {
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
  if (holder !== "owner" && holder !== "" && holder !== "kept") {
    return { problem: "Say that you have the item, or that its holder is unknown." };
  }
  const location = readText(form.location);
  if (location === undefined) return { problem: `Describe where the item is in up to ${longestText} characters.` };
  const heldByOwner = holder === "kept" ? null : holder === "owner";
  return { name, count, weightGrams, ...difference, heldByOwner, location: location || null };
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
  if ("problem" in condition) return condition;
  const supply = readSupply(form);
  return "problem" in supply ? supply : { distinction: distinction || null, ...condition, ...supply };
}

/** What someone entered about what is left of a supply, or what they need to correct. */
export function readSupply(form: Record<string, unknown>): Supply | { problem: string } {
  const fill = fills.find((known) => known === form.fill) ?? null;
  const amountGrams = readWholeNumber(form.amount, heaviestGrams);
  if (amountGrams === null && readText(form.amount) !== "") {
    return { problem: `Give what is left in whole grams up to ${heaviestGrams}, or leave it empty if you don't know it.` };
  }
  if (!fill && (form.fill !== "" || amountGrams !== null)) return { problem: "Say whether the supply is full or partly used." };
  // Browsers send nothing for a box that is not checked.
  const amountBasis = form.estimated === "on" ? "estimated" : "measured";
  return { fill, amountGrams, amountBasis: amountGrams === null ? null : amountBasis };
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

/** People write the same text in different ways. Pages show any space between words as one. */
export const plain = (text: string | null) => (text ?? "").normalize("NFC").trim().replace(/\s+/g, " ").toLowerCase();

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

export const piecesIn = (parts: { count: number }[]) => parts.reduce((total, { count }) => total + count, 0);

export const lentCount = ({ loans }: Pick<Item, "loans">) => piecesIn(loans);

export const storedCount = ({ stored }: Pick<Item, "stored">) => piecesIn(stored);

/** How many pieces are neither lent nor in a stash. */
export function onHand(item: Item) {
  return item.count - lentCount(item) - storedCount(item);
}

/** Why the item cannot stand for only this many pieces. null when it can. */
export function countProblem(item: Item, count: number) {
  const away = item.count - onHand(item);
  return count < away
    ? `${away} ${away === 1 ? "piece is" : "pieces are"} lent or in a stash, so the count cannot be lower than that.`
    : null;
}

/** Why the entry cannot tell who has the pieces on hand. null when it can, or when it does not say. */
export function holderProblem(owner: Space, item: Item, { count, heldByOwner }: Pick<ItemEntry, "count" | "heldByOwner">) {
  // While none is there, only a piece that the entry adds can have a holder.
  return owner.kind === "personal" && heldByOwner !== null && onHand(item) === 0 && count === item.count
    ? "None of the pieces is on hand, so nobody can be said to have them. Nothing was changed."
    : null;
}

/** What the loans of one holder have in common. Two people with an account can have the same name. */
export const holderKey = ({ holderId, holder }: Loan) => holderId ?? `without an account: ${holder}`;

/** The name of the last recorded holder, or how many pieces each one has. null when it is unknown. */
export function holderOf(item: Item) {
  const kept = [
    { key: "on hand", name: item.holder, count: item.heldCount },
    { key: null, name: null, count: onHand(item) - item.heldCount },
  ];
  const lent = item.loans.map((loan) => ({ key: holderKey(loan), name: loan.holder, count: loan.count }));
  const stored = item.stored.map(({ lastHolder, count }) => {
    const name = lastHolder && `${lastHolder} until stored`;
    return { key: name, name, count };
  });
  return describeShares([...kept, ...lent, ...stored]);
}

/** Where the item is, or how many pieces are where. null when it is unknown. */
export function locationOf(item: Item) {
  // What is recorded about pieces on hand still tells where the item belongs while all of it is lent.
  if (lentCount(item) === item.count) return item.location;
  const kept = { key: item.location, name: item.location, count: onHand(item) };
  return describeShares([kept, ...item.stored.map(({ stash, count }) => ({ key: stash, name: stash, count }))]);
}

/** The pieces with the same key belong together. An unknown name is null. */
function describeShares(parts: { key: string | null; name: string | null; count: number }[]) {
  const shares = [...Map.groupBy(parts.filter(({ count }) => count > 0), ({ key }) => key).values()];
  if (shares.length === 1) return shares[0][0].name;
  return shares.map((share) => `${share[0].name ?? "Unknown"}: ${piecesIn(share)}`).join(", ");
}

/** Whether gear in this condition can be used where it is. */
export function usability(condition: Condition | null) {
  if (condition === "broken" || condition === "spoiled") return "Unavailable";
  return condition ? "Available" : "Unknown";
}

/** How many pieces can surely be used now, on hand or in a stash. An association's need nobody who has them. */
export function usableCount(owner: Space, item: Item) {
  if (usability(item.condition) !== "Available") return 0;
  const known = owner.kind === "association" ? onHand(item) : item.heldCount;
  return storedCount(item) + (item.location ? known : 0);
}

/**
 * Whether the pieces that are not lent can be used now. An unknown fact leaves that open, unless the condition already
 * rules it out.
 */
export function availability(owner: Space, item: Item) {
  if (lentCount(item) === item.count) return "Unavailable";
  const usable = usability(item.condition);
  return usable === "Available" && usableCount(owner, item) === 0 ? "Unknown" : usable;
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
      `INSERT INTO items (id, owner_id, name, count, weight_grams, distinction, condition, fill, amount_grams, amount_basis,
         location, held_count, photo_key)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (id) DO NOTHING`,
    )
      .bind(id, owner.id, ...editableColumns(entry), entry.heldByOwner ? entry.count : 0, photoKey)
      .run();
    return meta.changes === 0 ? photoKey : null;
  });
}

/** The values of name, count, weight_grams, distinction, condition, fill, amount_grams, amount_basis and location. */
function editableColumns({ name, count, weightGrams, distinction, condition, fill, amountGrams, amountBasis, location }: ItemEntry) {
  return [name, count, weightGrams, distinction, condition, fill, amountGrams, amountBasis, location];
}

/** null when the item does not exist or belongs to someone else. */
export async function findItem(db: D1Database, owner: Pick<Space, "id">, id: string) {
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
  const { heldByOwner } = entry;
  const heldCount = heldByOwner === null ? keptPieces("?2") : heldByOwner ? `?2 - ${awayPieces}` : "0";
  let isSaved = false;
  await savePhoto(env, entry.photo, async (photoKey) => {
    // One transaction, so that saving twice at once leaves no replaced photo behind.
    const [before, update] = await env.DB.batch<{ photoKey: string | null }>([
      env.DB.prepare("SELECT photo_key AS photoKey FROM items WHERE id = ? AND owner_id = ?").bind(id, owner.id),
      env.DB.prepare(
        `UPDATE items SET name = ?1, count = ?2, weight_grams = ?3, distinction = ?4, condition = ?5, fill = ?6, amount_grams = ?7,
           amount_basis = ?8, location = ?9, held_count = ${heldCount}, photo_key = coalesce(?10, photo_key), last_change = ?11
         WHERE id = ?12 AND owner_id = ?13 AND last_change IN (?14, ?11)`,
        // Sending the form twice finds its own change the second time.
      ).bind(...editableColumns(entry), photoKey, change, id, owner.id, seen),
      endPermissions(env.DB, id),
    ]);
    isSaved = update.meta.changes > 0;
    return isSaved ? photoKey && before.results[0].photoKey : photoKey;
  });
  return isSaved;
}

/** What people can record about pieces that they only see, without managing the inventory. */
export type State = Omit<Difference, "distinction">;

const stateColumns: Record<keyof State, string> = {
  condition: "condition",
  fill: "fill",
  amountGrams: "amount_grams",
  amountBasis: "amount_basis",
};

/** Changes these facts of all the item's pieces. Returns false and changes nothing in the same case as `editItem`. */
export async function changeState(
  db: D1Database,
  owner: Pick<Space, "id">,
  id: string,
  changes: Partial<State>,
  { seen, change }: Change,
) {
  const facts = Object.keys(changes) as (keyof State)[]; // Object.keys() only promises texts.
  const { meta } = await db
    .prepare(
      `UPDATE items SET ${facts.map((fact) => `${stateColumns[fact]} = ?`).join(", ")}, last_change = ?
       WHERE id = ? AND owner_id = ? AND last_change IN (?, ?)`,
    )
    .bind(...facts.map((fact) => changes[fact]), change, id, owner.id, seen, change)
    .run();
  return meta.changes > 0;
}

/**
 * Records that the item belongs to another association than was recorded, takes it out of the kits of the wrong one and ends
 * the permissions to deposit it or to take it as a supply.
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
    db.prepare("DELETE FROM deposit_permissions WHERE changes() > 0 AND item_id = ?").bind(id),
    db
      .prepare(
        `DELETE FROM supply_permissions WHERE deposit_id IN
           (SELECT deposits.id FROM deposits JOIN items ON items.id = item_id WHERE item_id = ? AND last_change = ?)`,
      )
      .bind(id, change),
    db.prepare(`UPDATE kits SET last_change = ?2 WHERE ${wrongKits}`).bind(id, change),
    db.prepare(`DELETE FROM kit_items WHERE item_id = ?1 AND kit_id IN (SELECT id FROM kits WHERE ${wrongKits})`).bind(id),
  ]);
  return update.meta.changes > 0;
}

/**
 * Makes some of the item's pieces an item of their own, in the same kits and with a copy of the photo. It keeps the last
 * checked date, because splitting is not a sighting. Changes nothing if no piece would be left, too few are on hand, the
 * new identifier is taken or the item has changed since the form was opened, so a form that is sent twice splits once. The
 * pieces that the owner is known to have go first, as when they are lent.
 *
 * With `depositId` the pieces are some or all of that deposit instead of some on hand. They stay in the stash, as a deposit
 * with the new identifier and the same facts. The new item then has the last checked date of the deposit.
 */
export async function splitItem(env: Env, owner: Pick<Space, "id">, id: string, entry: SplitEntry, depositId?: string) {
  const photo = await openPhoto(env, () => findItem(env.DB, owner, id));
  await savePhoto(env, photo && (await photo.arrayBuffer()), async (photoKey) => {
    const { newId, pieces, distinction, condition, fill, amountGrams, amountBasis } = entry;
    const lastChecked = depositId ? "(SELECT deposits.last_checked_at FROM deposits WHERE deposits.id = ?10)" : "last_checked_at";
    const isThere = depositId
      ? "EXISTS (SELECT 1 FROM deposits WHERE id = ?10 AND item_id = items.id AND deposits.count >= ?1)"
      : `count - ${awayPieces} >= ?1`;
    // changes() makes each statement depend on whether the one before it did something.
    const [split] = await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO items (id, owner_id, name, count, weight_grams, distinction, condition, fill, amount_grams, amount_basis,
           held_count, location, last_checked_at, photo_key)
         SELECT ?2, owner_id, name, ?1, weight_grams, ?3, ?4, ?5, ?6, ?7, ${depositId ? "0" : "min(held_count, ?1)"}, location,
           ${lastChecked}, ?8
         FROM items WHERE id = ?9 AND owner_id = ?11 AND last_change = ?12 AND count > ?1 AND ${isThere}
         ON CONFLICT (id) DO NOTHING`,
      ).bind(pieces, newId, distinction, condition, fill, amountGrams, amountBasis, photoKey, id, depositId ?? null, owner.id, entry.seen),
      env.DB.prepare(
        `UPDATE items SET count = count - ?1, held_count = held_count - (SELECT held_count FROM items WHERE id = ?2), last_change = ?2
         WHERE id = ?3 AND changes() = 1`,
      ).bind(pieces, newId, id),
      ...(depositId ? moveDeposit(env.DB, depositId, newId, pieces) : []),
      env.DB.prepare(
        "INSERT INTO kit_items (kit_id, item_id) SELECT kit_id, ? FROM kit_items WHERE item_id = ? AND changes() = 1",
      ).bind(newId, id),
      env.DB.prepare(
        `UPDATE kits SET last_change = ?1
         WHERE changes() > 0 AND id IN (SELECT kit_id FROM kit_items WHERE item_id = ?1)`,
      ).bind(newId),
      endPermissions(env.DB, id),
    ]);
    return split.meta.changes === 0 ? photoKey : null;
  });
}

/** Makes these pieces of the deposit one of the new item. What was taken from it before stays in the history of the other. */
function moveDeposit(db: D1Database, id: string, newId: string, pieces: number) {
  return [
    db
      .prepare(
        `INSERT INTO deposits (id, item_id, stash_id, count, depositor_id, depositor_name, recorder_id, deposited_on,
           last_holder_id, last_holder_name, last_checked_at, held_count)
         SELECT ?1, ?1, stash_id, ?3, depositor_id, depositor_name, recorder_id, deposited_on,
           last_holder_id, last_holder_name, last_checked_at, min(held_count, ?3)
         FROM deposits WHERE id = ?2 AND changes() = 1`,
      )
      .bind(newId, id, pieces),
    takeFrom(db, id, pieces),
  ];
}

/** Takes pieces from the deposit if the statement before it did something. Those that the owner was known to have go first. */
export function takeFrom(db: D1Database, depositId: string, pieces: number) {
  return db
    .prepare("UPDATE deposits SET count = count - ?1, held_count = max(held_count - ?1, 0) WHERE id = ?2 AND changes() = 1")
    .bind(pieces, depositId);
}

/**
 * Records that someone has just seen the item and that its details are right. Returns false and changes nothing if the
 * details have changed since they were shown.
 */
export async function confirmSighting(db: D1Database, owner: Space, id: string, seen: string) {
  const [update] = await db.batch([
    db
      .prepare("UPDATE items SET last_checked_at = unixepoch() WHERE id = ? AND owner_id = ? AND last_change = ?")
      .bind(id, owner.id, seen),
    // Whoever saw the item saw what is in a stash only if all of it is there.
    db
      .prepare(
        `UPDATE deposits SET last_checked_at = unixepoch()
         WHERE changes() = 1 AND item_id = ?1 AND count = (SELECT items.count FROM items WHERE items.id = ?1)`,
      )
      .bind(id),
  ]);
  return update.meta.changes > 0;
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
