import type { Env } from "./env";
import {
  awayPieces,
  changeState,
  endPermissions,
  splitItem,
  supplyColumns,
  takeFrom,
  type Change,
  type Item,
  type State,
  type Supply,
} from "./inventory";
import { lostSpace } from "./loans";
import type { Person } from "./sessions";
import { nobodyHasCode, type Space } from "./spaces";

/** What tells which gear this is, without anything else about its owner's inventory. */
interface Gear extends Pick<Item, "name" | "count" | "weightGrams" | "distinction" | "condition" | "photoKey">, Supply {
  /** The name of the owner. */
  owner: string;
  /** The item's `lastChange`, or that of the loan which a deposit ends. */
  lastChange: string;
}

const gearColumns = `items.name, weight_grams AS weightGrams, distinction, condition, ${supplyColumns}, photo_key AS photoKey,
  (SELECT coalesce(spaces.name, people.name) FROM spaces LEFT JOIN people ON people.id = spaces.id
    WHERE spaces.id = items.owner_id) AS owner`;

/** Gear in a stash, as one person can see it. `count` is how many pieces of the deposit are still there. */
export interface StoredGear extends Gear {
  id: string;
  stashId: string;
  stash: string;
  depositor: string;
  recorder: string;
  /** The day of the deposit, such as 2026-03-05. */
  depositedOn: string;
  /** The name of the last recorded holder before the deposit. null when it was unknown. */
  lastHolder: string | null;
  /** When someone last confirmed a sighting of these pieces, in seconds since 1970. null when nobody has. */
  lastCheckedAt: number | null;
  /** Keep these two on the server, because they lead to the owner's inventory. */
  itemId: string;
  ownerId: string;
  /** How many pieces the whole item has, also elsewhere. Only its owner should see this. */
  itemCount: number;
  /** Not 0 when the person has a role in the stash, and can therefore check the gear. */
  isInStash: number;
  /**
   * Not 0 when the person can take the gear, as someone who manages the owner's inventory or with a role in the stash. For
   * supplies, that role needs a permission too.
   */
  canTake: number;
}

/** Whether person ?1 has a role in the stash of a row of `deposits`. */
const inStash = "EXISTS (SELECT 1 FROM access WHERE person_id = ?1 AND space_id = stash_id)";
/** Whether person ?1 manages the inventory of a row of `items`. */
const managesOwner = "EXISTS (SELECT 1 FROM access WHERE person_id = ?1 AND space_id = items.owner_id AND role <> 'contributor')";
/**
 * Whether person ?1 can take the gear of a row of `deposits` joined to its row of `items`. Provisional: a role in the stash is
 * not enough for supplies, because it is not decided when people may use the consumables of others.
 */
const canTake = `(${managesOwner} OR (${inStash} AND (fill IS NULL
  OR EXISTS (SELECT 1 FROM supply_permissions WHERE deposit_id = deposits.id AND taker_id = ?1))))`;

const storedGear = `SELECT deposits.id, deposits.count, stash_id AS stashId, stash.name AS stash, ${gearColumns},
    coalesce(depositor_name, depositor.name) AS depositor, recorder.name AS recorder, deposited_on AS depositedOn,
    coalesce(last_holder_name, last_holder.name) AS lastHolder, deposits.last_checked_at AS lastCheckedAt,
    items.last_change AS lastChange, item_id AS itemId, items.owner_id AS ownerId, items.count AS itemCount,
    ${inStash} AS isInStash, ${canTake} AS canTake
  FROM deposits JOIN items ON items.id = item_id JOIN spaces AS stash ON stash.id = stash_id
  JOIN people AS recorder ON recorder.id = recorder_id
  LEFT JOIN people AS depositor ON depositor.id = depositor_id LEFT JOIN people AS last_holder ON last_holder.id = last_holder_id
  WHERE deposits.count > 0`;

/** The gear in a stash, or the gear of an inventory that is in stashes. */
export async function listStored(db: D1Database, person: Person, space: Space) {
  const { results } = await db
    .prepare(
      `${storedGear} AND ${space.kind === "stash" ? "stash_id" : "items.owner_id"} = ?2
       ORDER BY items.name COLLATE NOCASE, deposited_on, deposits.rowid`,
    )
    .bind(person.id, space.id)
    .all<StoredGear>();
  return results;
}

/** null unless the gear is still there and the person has access to the stash or to the owner's inventory. */
export async function findStored(db: D1Database, person: Person, id: string) {
  return db
    .prepare(
      `${storedGear} AND deposits.id = ?2
       AND (isInStash OR EXISTS (SELECT 1 FROM access WHERE person_id = ?1 AND space_id = items.owner_id))`,
    )
    .bind(person.id, id)
    .first<StoredGear>();
}

/** What to tell someone who can see stored gear but may not do this with it. */
export const notInStash = "You can see this gear, but only someone with a role in its stash can do this. Nothing was changed.";

/** What to tell someone with a role in the stash who may not take these supplies. */
export const noPermission = ({ owner }: StoredGear) => `Zaino has no permission for you to take these supplies of ${owner}.`;

/** What to tell someone who tried to take stored gear that they can see but may not take. */
export const cannotTake = (gear: StoredGear) => (gear.isInStash ? `${noPermission(gear)} Nothing was changed.` : notInStash);

/** What to tell someone who records an amount of other gear, or no amount. Only the inventory decides what is a supply. */
export const onlySupplies = "Only supplies have an amount left, which is full or partly used. Nothing was changed.";

/** Gear that a person may record as left in a stash. */
export interface DepositableGear extends Gear {
  /** The identifier of the item, of the loan or of the permission that lets the person do so. */
  id: string;
  itemId: string;
  /** null when the pieces are on hand. A loan ends with all its pieces. */
  loanId: string | null;
  depositorId: string | null;
  /** The name of whoever leaves it. */
  depositor: string;
  /** The name of whoever lets the person record it. null when they need nobody's permission. */
  giver: string | null;
  /** Not 0 when the person can let someone else record it instead. */
  canPermit: number;
}

/** Person ?1 and whoever lets them record deposits. Without this limit, each query would read the gear of everyone. */
const involved = "(SELECT ?1 UNION SELECT giver_id FROM deposit_permissions WHERE recorder_id = ?1)";

/**
 * Who of those involved may record the deposit of which gear without anyone's permission. That is everyone with access to
 * the inventory for its pieces on hand, and the holder or whoever manages the inventory for lent pieces. The first leave the
 * pieces themselves, and lent pieces are left by their holder.
 */
const authorities = `WITH authorities AS (
  SELECT access.person_id AS person_id, role <> 'contributor' AS can_permit, items.id AS id, items.id AS item_id, NULL AS loan_id,
    items.count - ${awayPieces} AS count, items.last_change AS last_change, access.person_id AS depositor_id, NULL AS depositor_name
  FROM access JOIN items ON items.owner_id = access.space_id
  WHERE access.person_id IN ${involved}
  UNION ALL
  SELECT party.id, 1, loans.id, item_id, loans.id, loans.count, loans.last_change, loans.holder_id, holder_name
  FROM loans JOIN items ON items.id = item_id
  JOIN people AS party ON (party.id = loans.holder_id AND ${lostSpace} IS NULL)
    OR EXISTS (SELECT 1 FROM access WHERE person_id = party.id AND space_id = items.owner_id AND role <> 'contributor')
  WHERE returned_at IS NULL AND party.id IN ${involved}
)`;

/** A permission counts only while whoever gave it may still record the deposit themselves. */
const openPermissions = `deposit_permissions AS permissions JOIN authorities
  ON person_id = giver_id AND can_permit AND authorities.item_id = permissions.item_id AND authorities.loan_id IS permissions.loan_id
    AND (permissions.loan_id IS NULL OR last_change = loan_change)`;

/** CROSS JOIN only fixes the order, because SQLite would otherwise look for these few chances in all items. */
const depositableGear = `${authorities},
  chances AS (
    SELECT id, item_id, loan_id, count, last_change, depositor_id, depositor_name, NULL AS giver_id, can_permit
    FROM authorities WHERE person_id = ?1 AND count > 0
    UNION ALL
    SELECT permissions.id, permissions.item_id, permissions.loan_id, permissions.count, last_change, depositor_id, depositor_name,
      giver_id, 0
    FROM ${openPermissions} WHERE permissions.recorder_id = ?1
  )
  SELECT chances.id, item_id AS itemId, loan_id AS loanId, chances.count, chances.last_change AS lastChange, ${gearColumns},
    depositor_id AS depositorId, coalesce(depositor_name, depositor.name) AS depositor, giver.name AS giver,
    can_permit AS canPermit
  FROM chances CROSS JOIN items ON items.id = item_id
  LEFT JOIN people AS depositor ON depositor.id = depositor_id LEFT JOIN people AS giver ON giver.id = giver_id`;

export async function listDepositable(db: D1Database, person: Person) {
  const { results } = await db
    .prepare(`${depositableGear} ORDER BY items.name COLLATE NOCASE, chances.id`)
    .bind(person.id)
    .all<DepositableGear>();
  return results;
}

/** null when there is no such gear or the person may not record its deposit. */
export async function findDepositable(db: D1Database, person: Person, id: string) {
  return db.prepare(`${depositableGear} WHERE chances.id = ?2`).bind(person.id, id).first<DepositableGear>();
}

/** undefined unless the field is a day that has already begun somewhere on Earth. */
export function readDay(field: unknown) {
  const day = typeof field === "string" && /^\d{4}-\d\d-\d\d$/.test(field) ? new Date(field) : null;
  if (!day || Number.isNaN(day.getTime()) || day.toISOString().slice(0, 10) !== field) return undefined;
  return field <= latestDay() ? field : undefined;
}

/** The day where it is latest, which is 14 hours ahead of UTC. */
export const latestDay = () => new Date(Date.now() + 14 * 3_600_000).toISOString().slice(0, 10);

export const noDay = "Give the day on which it was left there. It cannot be in the future.";

/**
 * Records under a new identifier that the gear's depositor left it in the stash, which ends their loan of it. It makes
 * nobody a holder. Changes nothing if fewer pieces are there or permitted, only a part of a loan would be left or the gear has changed
 * since the form was opened, so a form that is sent twice records one deposit. Provisional: of the pieces on hand, those that
 * the owner is known to have go first. They are the last recorded holder only if they had all that were left.
 */
export async function deposit(
  db: D1Database,
  recorder: Person,
  stash: Space,
  gear: DepositableGear,
  { newId, pieces, day, seen }: { newId: string; pieces: number; day: string; seen: string },
) {
  if (pieces > gear.count) return; // More may be on hand than a permission is for.
  const isNew = "NOT EXISTS (SELECT 1 FROM deposits WHERE id = ?1)";
  // changes() makes each statement depend on whether the one before it did something.
  const taking = gear.loanId
    ? [
        db
          .prepare(
            `UPDATE loans SET returned_at = unixepoch(), last_change = ?1
             WHERE id = ?2 AND last_change = ?3 AND returned_at IS NULL AND count = ?4 AND ${isNew}`,
          )
          .bind(newId, gear.loanId, seen, pieces),
        db.prepare("UPDATE items SET last_change = ? WHERE id = ? AND changes() = 1").bind(newId, gear.itemId),
      ]
    : [
        db
          .prepare(`UPDATE items SET last_change = ?1 WHERE id = ?2 AND last_change = ?3 AND count - ${awayPieces} >= ?4 AND ${isNew}`)
          .bind(newId, gear.itemId, seen, pieces),
      ];
  await db.batch([
    ...taking,
    db
      .prepare(
        `INSERT INTO deposits (id, item_id, stash_id, count, depositor_id, depositor_name, recorder_id, deposited_on,
           last_holder_id, last_holder_name, last_checked_at, held_count)
         SELECT ?1, items.id, ?3, ?4, ?5, ?6, ?7, ?8, CASE WHEN ?9 IS NOT NULL THEN ?5 WHEN held_count >= ?4 THEN owner_id END, ?6,
           items.last_checked_at, coalesce((SELECT loans.held_count FROM loans WHERE loans.id = ?9), min(held_count, ?4))
         FROM items WHERE items.id = ?2 AND changes() = 1`,
      )
      .bind(
        newId,
        gear.itemId,
        stash.id,
        pieces,
        gear.depositorId,
        gear.depositorId ? null : gear.depositor,
        recorder.id,
        day,
        gear.loanId,
      ),
    db
      .prepare("UPDATE items SET held_count = max(held_count - ?, 0) WHERE id = ? AND changes() = 1")
      .bind(gear.loanId ? 0 : pieces, gear.itemId),
    db.prepare("DELETE FROM deposit_permissions WHERE id = ? AND changes() = 1").bind(gear.id),
    endPermissions(db, gear.itemId),
  ]);
}

/**
 * Records under a new identifier that the person took pieces out of the stash and is now their holder. Returns null and
 * changes nothing if they may not, fewer are there or the gear has changed since the form was opened. A form that is sent
 * twice takes them once. `ownItem` is the item if it is their own, and otherwise null.
 */
export async function withdraw(
  db: D1Database,
  taker: Person,
  depositId: string,
  { newId, pieces, seen }: { newId: string; pieces: number; seen: string },
) {
  const isPossible = `last_change = ?3 AND NOT EXISTS (SELECT 1 FROM withdrawals WHERE id = ?2)
    AND id = (SELECT item_id FROM deposits WHERE deposits.id = ?4 AND deposits.count >= ?5 AND ${canTake})`;
  const [, , , , taken] = await db.batch<{ ownItem: string | null }>([
    // This comes first, because an owner needs no loan and the deposit still has the held_count from before.
    db
      .prepare(
        `INSERT INTO loans (id, item_id, count, held_count, holder_id)
         SELECT ?2, id, ?5, (SELECT min(deposits.held_count, ?5) FROM deposits WHERE deposits.id = ?4), ?1 FROM items
         WHERE owner_id <> ?1 AND ${isPossible}`,
      )
      .bind(taker.id, newId, seen, depositId, pieces),
    // What their owner takes back is on hand again and with them, which says nothing about the other pieces.
    db
      .prepare(`UPDATE items SET last_change = ?2, held_count = held_count + CASE owner_id WHEN ?1 THEN ?5 ELSE 0 END WHERE ${isPossible}`)
      .bind(taker.id, newId, seen, depositId, pieces),
    db
      .prepare("INSERT INTO withdrawals (id, deposit_id, taker_id, count) SELECT ?, ?, ?, ? WHERE changes() = 1")
      .bind(newId, depositId, taker.id, pieces),
    takeFrom(db, depositId, pieces),
    db
      .prepare(
        `SELECT CASE owner_id WHEN taker_id THEN items.id END AS ownItem
         FROM withdrawals JOIN deposits ON deposits.id = deposit_id JOIN items ON items.id = item_id
         WHERE withdrawals.id = ? AND deposit_id = ? AND taker_id = ?`,
      )
      .bind(newId, depositId, taker.id),
  ]);
  return taken.results.length > 0 ? taken.results[0] : null;
}

/**
 * Records that someone has just seen the gear in the stash and that its details are right. Returns false and changes nothing
 * if the details have changed since they were shown.
 */
export async function confirmStoredSighting(db: D1Database, { id, itemId }: StoredGear, seen: string) {
  const [update] = await db.batch([
    db
      .prepare(
        `UPDATE deposits SET last_checked_at = unixepoch()
         WHERE id = ? AND count > 0 AND (SELECT last_change FROM items WHERE items.id = item_id) = ?`,
      )
      .bind(id, seen),
    // Whoever saw what is in the stash saw the whole item only if all of it is there.
    db
      .prepare(
        `UPDATE items SET last_checked_at = unixepoch()
         WHERE changes() = 1 AND id = ? AND count = (SELECT deposits.count FROM deposits WHERE deposits.id = ?)`,
      )
      .bind(itemId, id),
  ]);
  return update.meta.changes > 0;
}

/**
 * Changes these facts of some pieces of the gear in the stash and of no others of the owner's, which makes them an item of
 * their own if there are any. Returns the gear as it is then, or null if nothing changed because fewer pieces are there or
 * the gear has changed since the form was opened. A form that is sent twice changes it once, and may then find no `gear`
 * any more.
 */
export async function changeStored(
  env: Env,
  person: Person,
  gear: StoredGear | null,
  pieces: number,
  changes: Partial<State>,
  { seen, change }: Change,
) {
  // After the form split pieces off, its change is also the last one of the pieces it left alone.
  if (gear && gear.lastChange !== change && pieces <= gear.count) {
    const { id, itemId, ownerId } = gear;
    const changed = { ...gear, ...changes };
    const isSame = (Object.keys(changes) as (keyof State)[]).every((fact) => changed[fact] === gear[fact]); // as in changeState()
    if (pieces === gear.itemCount || isSame) {
      await changeState(env.DB, { id: ownerId }, itemId, changes, { seen, change });
    } else {
      await splitItem(env, { id: ownerId }, itemId, { ...changed, newId: change, pieces, seen }, id);
    }
  }
  const splitOff = await findStored(env.DB, person, change);
  if (splitOff) return splitOff;
  const changed = gear && (await findStored(env.DB, person, gear.id));
  return changed?.lastChange === change ? changed : null;
}

/** Someone who may record one deposit of the gear for whoever let them. */
export interface DepositPermission {
  id: string;
  recorder: string;
  count: number;
}

/** What the person has let others record about this gear and may still take back. */
export async function listPermissions(db: D1Database, giver: Person, gear: DepositableGear) {
  const { results } = await db
    .prepare(
      `${authorities} SELECT permissions.id, people.name AS recorder, permissions.count
       FROM ${openPermissions} JOIN people ON people.id = recorder_id
       WHERE giver_id = ?1 AND authorities.id = ?2 ORDER BY permissions.rowid`,
    )
    .bind(giver.id, gear.id)
    .all<DepositPermission>();
  return results;
}

/**
 * Lets the person with this code record one deposit of up to this many pieces of the gear, and see until then which gear it
 * is. Returns what the giver needs to correct, or null. Adding the same identifier again changes nothing.
 */
export async function permitDeposit(
  db: D1Database,
  giver: Person,
  gear: DepositableGear,
  { newId, code, pieces }: { newId: string; code: string; pieces: number },
) {
  if (code === giver.id) return { problem: "You can record this deposit yourself." };
  if (pieces > gear.count || (gear.loanId && pieces < gear.count)) return { problem: wrongPieces(gear) };
  await db
    .prepare(
      `INSERT INTO deposit_permissions (id, item_id, loan_id, loan_change, count, giver_id, recorder_id)
       SELECT ?, ?, ?, ?, ?, ?, id FROM people WHERE id = ? ON CONFLICT (id) DO NOTHING`,
    )
    .bind(newId, gear.itemId, gear.loanId, gear.loanId && gear.lastChange, pieces, giver.id, code)
    .run();
  const saved = await db.prepare("SELECT 1 FROM deposit_permissions WHERE id = ? AND giver_id = ?").bind(newId, giver.id).first();
  return saved ? null : { problem: nobodyHasCode };
}

export async function endPermission(db: D1Database, giver: Person, id: string) {
  await db.prepare("DELETE FROM deposit_permissions WHERE id = ? AND giver_id = ?").bind(id, giver.id).run();
}

export const wrongPieces = ({ count, loanId }: DepositableGear) =>
  loanId ? `This loan ends as a whole, so all ${count} of its pieces have to be left.` : `Give a number of pieces from 1 to ${count}.`;
