import {
  awayPieces,
  endPermissions,
  holderKey,
  longestText,
  noPieces,
  readPieces,
  readText,
  supplyColumns,
  type Change,
  type Item,
  type Loan,
  type Supply,
} from "./inventory";
import type { Person } from "./sessions";
import { listSharedSpaces, nobodyHasCode, personalSpace, type Space } from "./spaces";

/** What the holder can see of gear that someone else owns. It tells nothing about the owner's other gear. */
export interface BorrowedGear
  extends Pick<Loan, "id" | "count" | "lentAt" | "lastChange">,
    Pick<Item, "name" | "weightGrams" | "distinction" | "condition" | "photoKey">,
    Supply {
  /** null when the owner has no account. */
  ownerId: string | null;
  /** The name of the owner. */
  owner: string;
  /**
   * The name of the association that owns it, or of the stash that it was taken from, if the holder has lost access there
   * and can therefore only return it. Otherwise null, as for everyone who manages the inventory of its owner.
   */
  lostSpace: string | null;
}

/** Someone who takes gear. Only one of these is known: who they are here, or the name of someone without an account. */
type Recipient = { id: string; name: null } | { id: null; name: string };

/** `BorrowedGear.lostSpace` for a row of `loans` joined to its row of `items`. */
export const lostSpace = `(SELECT name FROM former_access JOIN spaces ON spaces.id = space_id
  WHERE person_id = loans.holder_id
    AND space_id IN (items.owner_id,
      (SELECT stash_id FROM withdrawals JOIN deposits ON deposits.id = deposit_id WHERE withdrawals.id = loans.id))
    AND NOT EXISTS (SELECT 1 FROM access WHERE access.space_id = spaces.id AND access.person_id = loans.holder_id)
    AND NOT EXISTS (SELECT 1 FROM access WHERE person_id = loans.holder_id AND access.space_id = items.owner_id AND role <> 'contributor'))`;

const borrowedGear = `SELECT loans.id, loans.count, lent_at AS lentAt, loans.last_change AS lastChange, coalesce(gear, items.name) AS name,
    weight_grams AS weightGrams, distinction, condition, ${supplyColumns}, photo_key AS photoKey, owner_id AS ownerId,
    coalesce(owner_name, spaces.name, people.name) AS owner,
    ${lostSpace} AS lostSpace
  FROM loans LEFT JOIN items ON items.id = item_id
  LEFT JOIN spaces ON spaces.id = items.owner_id LEFT JOIN people ON people.id = items.owner_id
  WHERE returned_at IS NULL AND loans.holder_id = ?`;

export async function listBorrowed(db: D1Database, person: Person) {
  const { results } = await db.prepare(`${borrowedGear} ORDER BY name COLLATE NOCASE, loans.id`).bind(person.id).all<BorrowedGear>();
  return results;
}

/** null unless the person has the gear now. */
export async function findBorrowed(db: D1Database, person: Person, id: string) {
  return db.prepare(`${borrowedGear} AND loans.id = ?`).bind(person.id, id).first<BorrowedGear>();
}

/** What someone borrowed from an owner without an account. */
interface BorrowedEntry {
  gear: string;
  count: number;
  owner: string;
}

/** The usable content of a submitted form about borrowed gear, or what its sender needs to correct. */
export function readBorrowedEntry(form: Record<string, unknown>): BorrowedEntry | { problem: string } {
  const [gear, owner] = [readText(form.name), readText(form.lender)];
  if (!gear || !owner) return { problem: `Say what you borrowed and who owns it, each in up to ${longestText} characters.` };
  const count = readPieces(form.count);
  return count === null ? { problem: noPieces } : { gear, count, owner };
}

/** Records gear that the person has now. Adding the same identifier again changes nothing. */
export async function addBorrowed(db: D1Database, holder: Person, id: string, { gear, count, owner }: BorrowedEntry) {
  await db
    .prepare("INSERT INTO loans (id, owner_name, gear, count, holder_id) VALUES (?, ?, ?, ?, ?) ON CONFLICT (id) DO NOTHING")
    .bind(id, owner, gear, count, holder.id)
    .run();
}

/** The sides of an outstanding loan on which the person is: their own as its holder, and the owner whose gear they can see. */
export async function listSides(db: D1Database, person: Person, id: string) {
  const loan = await db
    .prepare(
      `SELECT loans.holder_id AS holderId, owner_id AS ownerId FROM loans LEFT JOIN items ON items.id = item_id
       WHERE loans.id = ? AND returned_at IS NULL`,
    )
    .bind(id)
    .first<{ holderId: string | null; ownerId: string | null }>();
  if (!loan) return [];
  const spaces = [personalSpace(person), ...(await listSharedSpaces(db, person))];
  return spaces.filter((space) => space.id === loan.holderId || space.id === loan.ownerId);
}

/** The loans of these items by who has the gear, in the order of their names. */
export function groupByHolder(items: Item[]) {
  const loans = items.flatMap((item) => item.loans.map((loan) => ({ item, loan })));
  const groups = Map.groupBy(loans, ({ loan }) => holderKey(loan));
  return [...groups.values()]
    .map((lent) => ({ holder: lent[0].loan.holder, lent }))
    .sort((one, other) => one.holder.localeCompare(other.holder));
}

/**
 * Who takes the gear according to a submitted form, or what its sender needs to correct. `current` are its owner and its
 * holder.
 */
async function readRecipient(
  db: D1Database,
  form: Record<string, unknown>,
  current: (string | null | undefined)[],
): Promise<Recipient | { problem: string }> {
  const [code, name] = [readText(form.person), readText(form.name)];
  if (!code === !name) return { problem: `Give either a personal code or a name of up to ${longestText} characters.` };
  if (name) return { id: null, name };
  const person = await db.prepare("SELECT id FROM people WHERE id = ?").bind(code).first<Pick<Person, "id">>();
  if (!person) return { problem: nobodyHasCode };
  if (current.includes(person.id)) return { problem: "This person owns it or has it already. When its owner has it back, record its return." };
  return { id: person.id, name: null };
}

/** To whom the owner lends an item. */
export const readBorrower = (db: D1Database, owner: Space, form: Record<string, unknown>) => readRecipient(db, form, [owner.id]);

/** To whom the holder gives the gear. Leave out the loan when it is not theirs any more. */
export async function readNextHolder(db: D1Database, holder: Person, form: Record<string, unknown>, loan?: BorrowedGear | null) {
  const recipient = await readRecipient(db, form, [holder.id, loan?.ownerId]);
  if (loan?.ownerId === null && !("problem" in recipient) && recipient.id === null) {
    return { problem: `${loan.owner} has no account either, so nobody could see this loan any more. Keep it until ${loan.owner} has the gear back.` };
  }
  return recipient;
}

/**
 * Lends some of the item's pieces under a new identifier. Returns false and changes nothing if fewer are on hand or the
 * item has changed since the form was opened. A form that is sent twice lends once. Provisional: the pieces that the owner is
 * known to have go first.
 */
export async function lend(
  db: D1Database,
  owner: Space,
  itemId: string,
  { newId, pieces, seen, recipient }: { newId: string; pieces: number; seen: string; recipient: Recipient },
) {
  // changes() makes the update depend on whether the insert found the pieces.
  const [, , lent] = await db.batch([
    db
      .prepare(
        `INSERT INTO loans (id, item_id, count, held_count, holder_id, holder_name)
         SELECT ?1, id, ?5, min(held_count, ?5), ?6, ?7 FROM items
         WHERE id = ?2 AND owner_id = ?3 AND last_change = ?4 AND count - ${awayPieces} >= ?5
         ON CONFLICT (id) DO NOTHING`,
      )
      .bind(newId, itemId, owner.id, seen, pieces, recipient.id, recipient.name),
    db
      .prepare(
        `UPDATE items SET last_change = ?1, held_count = held_count - (SELECT loans.held_count FROM loans WHERE loans.id = ?1)
         WHERE id = ?2 AND changes() = 1`,
      )
      .bind(newId, itemId),
    db.prepare("SELECT 1 FROM loans WHERE id = ? AND item_id = ?").bind(newId, itemId),
    endPermissions(db, itemId),
  ]);
  return lent.results.length > 0;
}

/** What to add when a loan has changed since its record was opened. Provisional: Zaino does not keep the claim it refuses. */
export const unresolved = "If the holder is wrong, settle it with each other first, because Zaino cannot tell who is right.";

/** Provisional: whether someone who lost access may still hand the gear over is not decided. */
export const onlyReturn = (space: string) => `You no longer have access to ${space}, so you can only return its gear.`;

/**
 * Records that the holder gave the gear to someone, who is then responsible for it. Returns false and changes nothing for
 * anyone but its current holder and if the loan has changed since the form was opened.
 */
export async function handOver(db: D1Database, holder: Person, id: string, recipient: Recipient, { seen, change }: Change) {
  const [, , saved] = await db.batch([
    db
      .prepare(
        `UPDATE loans SET holder_id = ?, holder_name = ?, last_change = ?
         WHERE id = ? AND holder_id = ? AND last_change = ? AND returned_at IS NULL`,
      )
      .bind(recipient.id, recipient.name, change, id, holder.id, seen),
    db
      .prepare("UPDATE items SET last_change = ? WHERE changes() = 1 AND id = (SELECT item_id FROM loans WHERE loans.id = ?)")
      .bind(change, id),
    wasSaved(db, id, change),
  ]);
  return saved.results.length > 0;
}

/**
 * Records that the owner has the gear again, as `party` says, which is its holder or its owner. Returns false and changes
 * nothing for anyone else and if the loan has changed since the form was opened, because someone else may have the gear.
 */
export async function returnLoan(db: D1Database, party: Pick<Space, "id">, id: string, { seen, change }: Change) {
  const [, , saved] = await db.batch([
    db
      .prepare(
        `UPDATE loans SET returned_at = unixepoch(), last_change = ?1
         WHERE id = ?2 AND last_change = ?3 AND returned_at IS NULL
           AND ?4 IN (holder_id, (SELECT owner_id FROM items WHERE items.id = item_id))`,
      )
      .bind(change, id, seen, party.id),
    // A person who had all the other pieces on hand, or had none there, now has all. Otherwise the return only gives back what
    // they were known to have before the loan.
    db
      .prepare(
        `UPDATE items SET last_change = ?1, held_count = items.held_count + CASE
           WHEN items.held_count = items.count - ${awayPieces} - returned.count AND EXISTS (SELECT 1 FROM people WHERE id = owner_id)
           THEN returned.count ELSE returned.held_count END
         FROM loans AS returned WHERE changes() = 1 AND returned.id = ?2 AND items.id = returned.item_id`,
      )
      .bind(change, id),
    wasSaved(db, id, change),
  ]);
  return saved.results.length > 0;
}

/** Finds the loan if this change of it was saved, also when that was by the same form before. */
function wasSaved(db: D1Database, id: string, change: string) {
  return db.prepare("SELECT 1 FROM loans WHERE id = ? AND last_change = ?").bind(id, change);
}
