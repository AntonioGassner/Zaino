import { awayPieces } from "./inventory";

/** What `canManage` in src/spaces.ts decides, for a row of `access`. */
const canManage = "role <> 'contributor'";

/** Whether the person, given as an SQL expression, manages the inventory of a row of `items`. */
export const managesOwner = (person: string) =>
  `EXISTS (SELECT 1 FROM access WHERE access.person_id = ${person} AND access.space_id = items.owner_id AND ${canManage})`;

/** `BorrowedGear.lostSpace` for a row of `loans` joined to its row of `items`. */
export const lostSpace = `(SELECT name FROM former_access JOIN spaces ON spaces.id = space_id
  WHERE person_id = loans.holder_id
    AND space_id IN (items.owner_id,
      (SELECT stash_id FROM withdrawals JOIN deposits ON deposits.id = deposit_id WHERE withdrawals.id = loans.id))
    AND NOT EXISTS (SELECT 1 FROM access WHERE access.space_id = spaces.id AND access.person_id = loans.holder_id)
    AND NOT ${managesOwner("loans.holder_id")})`;

/** Person ?1 and whoever lets them record deposits. Without this limit, each query would read the gear of everyone. */
const involved = "(SELECT ?1 UNION SELECT giver_id FROM deposit_permissions WHERE recorder_id = ?1)";

/**
 * Who of those involved may record the deposit of which gear without anyone's permission. That is everyone with access to
 * the inventory for its pieces on hand, and the holder or whoever manages the inventory for lent pieces. The first leave the
 * pieces themselves, and lent pieces are left by their holder.
 */
export const authorities = `WITH authorities AS (
  SELECT access.person_id AS person_id, ${canManage} AS can_permit, items.id AS id, items.id AS item_id, NULL AS loan_id,
    items.count - ${awayPieces} AS count, items.last_change AS last_change, access.person_id AS depositor_id, NULL AS depositor_name
  FROM access JOIN items ON items.owner_id = access.space_id
  WHERE access.person_id IN ${involved}
  UNION ALL
  SELECT party.id, 1, loans.id, item_id, loans.id, loans.count, loans.last_change, loans.holder_id, holder_name
  FROM loans JOIN items ON items.id = item_id
  JOIN people AS party ON (party.id = loans.holder_id AND ${lostSpace} IS NULL)
    OR ${managesOwner("party.id")}
  WHERE returned_at IS NULL AND party.id IN ${involved}
)`;

/** A permission counts only while whoever gave it may still record the deposit themselves. */
export const openPermissions = `deposit_permissions AS permissions JOIN authorities
  ON person_id = giver_id AND can_permit AND authorities.item_id = permissions.item_id AND authorities.loan_id IS permissions.loan_id
    AND (permissions.loan_id IS NULL OR last_change = loan_change)`;

/**
 * Ends what the person let others deposit and may no longer let them, so that it does not come back with their access. Runs
 * after a change of their access.
 */
export function endLostPermissions(db: D1Database, giverId: string) {
  return db
    .prepare(
      `${authorities} DELETE FROM deposit_permissions
       WHERE giver_id = ?1 AND id NOT IN (SELECT permissions.id FROM ${openPermissions} WHERE giver_id = ?1)`,
    )
    .bind(giverId);
}
