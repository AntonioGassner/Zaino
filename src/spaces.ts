import type { Person } from "./sessions";

/** Someone's private inventory, an association with its inventory, or a stash, as one person may use it. */
export interface Space {
  id: string;
  kind: "personal" | "association" | "stash";
  name: string;
  /** What the person may do there. An owner has a personal space, and the other two roles exist only elsewhere. */
  role: "owner" | "administrator" | "contributor";
}

const accessibleSpaces = `SELECT spaces.id, kind, coalesce(spaces.name, people.name) AS name, role
  FROM access JOIN spaces ON spaces.id = space_id JOIN people ON people.id = person_id
  WHERE person_id = ?`;

export function personalSpace({ id, name }: Person): Space {
  return { id, kind: "personal", name, role: "owner" };
}

/** The associations and stashes that the person can access. */
export async function listSharedSpaces(db: D1Database, person: Person) {
  const { results } = await db
    .prepare(`${accessibleSpaces} AND kind <> 'personal' ORDER BY spaces.name COLLATE NOCASE, spaces.id`)
    .bind(person.id)
    .all<Space>();
  return results;
}

/** Between these the person can correct who owns an item. Private inventories stay out of it, also their own. */
export const isAdministeredAssociation = ({ kind, role }: Space) => kind === "association" && role === "administrator";

export async function listAdministeredAssociations(db: D1Database, person: Person) {
  return (await listSharedSpaces(db, person)).filter(isAdministeredAssociation);
}

/** null when the space does not exist or the person has no access to it. */
export async function findSpace(db: D1Database, person: Person, id: string) {
  return db.prepare(`${accessibleSpaces} AND spaces.id = ?`).bind(person.id, id).first<Space>();
}

/** The tables whose records belong to a space. */
export type OwnedTable = "items" | "kits" | "lender_notes";

/** The space that owns the record. null when the record does not exist or the person has no access to its owner. */
export async function findOwner(db: D1Database, person: Person, table: OwnedTable, id: string) {
  return db
    .prepare(`${accessibleSpaces} AND spaces.id = (SELECT owner_id FROM ${table} WHERE id = ?)`)
    .bind(person.id, id)
    .first<Space>();
}

/** What the paths of the space's own pages start with. */
export function pathOf({ id, kind }: Space) {
  return kind === "personal" ? "" : `/spaces/${id}`;
}

/** Whether the person may change everything in the space. Contributors can only help with checks and conditions. */
export function canManage({ role }: Space) {
  return role !== "contributor";
}

/** What to tell someone who can see a record but may not do this with it. */
export const onlyAdministrators = "Only an administrator can do this. Nothing was changed.";

/** What to tell everyone else, whether or not the record exists. */
export const nothingToSee = "There is nothing here that you can see.";

export const sharedRoles = ["contributor", "administrator"] as const satisfies Space["role"][];
export type SharedRole = (typeof sharedRoles)[number];

export interface Member {
  /** The identifier of the person, who gives it as their personal code to administrators and to whoever they take gear from. */
  id: string;
  name: string;
  role: SharedRole;
}

/** Someone whom an administrator of the space can name by their personal code. `role` is null while they have no access. */
export interface Candidate extends Omit<Member, "role"> {
  space: string;
  role: SharedRole | null;
}

/** Whom the pairs of a space and a personal code name, without those that nobody has. */
export async function findCandidates(db: D1Database, pairs: { space: string; person: string }[]) {
  const { results } = await db
    .prepare(
      `SELECT DISTINCT value ->> 'space' AS space, people.id, name, role FROM json_each(?)
       JOIN people ON people.id = value ->> 'person'
       LEFT JOIN access ON person_id = people.id AND space_id = value ->> 'space'`,
    )
    .bind(JSON.stringify(pairs))
    .all<Candidate>();
  return results;
}

export async function listMembers(db: D1Database, space: Space) {
  const { results } = await db
    .prepare(
      `SELECT people.id, name, role FROM access JOIN people ON people.id = person_id
       WHERE space_id = ? ORDER BY name COLLATE NOCASE, people.id`,
    )
    .bind(space.id)
    .all<Member>();
  return results;
}

/** What an administrator entered to give someone access, or what they need to correct. */
export function readGrant(form: Record<string, unknown>): Omit<Member, "name"> | { problem: string } {
  const id = typeof form.person === "string" ? form.person.trim() : "";
  const role = sharedRoles.find((known) => known === form.role);
  return role ? { id, role } : { problem: "Choose one of the listed roles." };
}

export const nobodyHasCode = "Nobody here has this code. Ask the person to copy it from their own page.";

export const needsAdministrator = ({ name }: Space) => `${name} needs an administrator. Make someone else one first.`;

/** Agents' requests about someone's access show what it is now, so they end when it changes. Runs right after the change. */
function endRequests(db: D1Database, space: Space, personId: string) {
  return db
    .prepare("DELETE FROM agent_requests WHERE changes() > 0 AND change ->> 'space' = ? AND change ->> 'person' = ?")
    .bind(space.id, personId);
}

/**
 * Ends what someone who does not administer the space has let others deposit of its gear, or of what they took from it, so
 * that it does not come back with their access. Runs after a change of their access.
 */
function endPermissions(db: D1Database, space: Space, personId: string) {
  return db
    .prepare(
      `DELETE FROM deposit_permissions
       WHERE giver_id = ?2 AND NOT EXISTS (SELECT 1 FROM access WHERE person_id = ?2 AND space_id = ?1 AND role = 'administrator')
         AND (item_id IN (SELECT id FROM items WHERE owner_id = ?1)
           OR loan_id IN (SELECT withdrawals.id FROM withdrawals JOIN deposits ON deposits.id = deposit_id WHERE stash_id = ?1))`,
    )
    .bind(space.id, personId);
}

/**
 * Ends the imports into the space of someone who does not administer it, so that they do not come back with their access.
 * Runs after a change of their access.
 */
function endImports(db: D1Database, space: Space, personId: string) {
  return db
    .prepare(
      `DELETE FROM imports
       WHERE person_id = ?2 AND space_id = ?1
         AND NOT EXISTS (SELECT 1 FROM access WHERE person_id = ?2 AND space_id = ?1 AND role = 'administrator')`,
    )
    .bind(space.id, personId);
}

/** Provisional: who may appoint a new administrator once the last one is gone is still open. */
const anotherAdministrator = `EXISTS (SELECT 1 FROM access AS other
  WHERE other.space_id = access.space_id AND other.person_id <> access.person_id AND other.role = 'administrator')`;

/**
 * Gives the person this role, also when they had another one. Returns false and changes nothing if nobody has the code
 * or the space would lose its last administrator.
 */
export async function grantAccess(db: D1Database, space: Space, { id, role }: Omit<Member, "name">) {
  const [granted] = await db.batch([
    db
      .prepare(
        `INSERT INTO access (person_id, space_id, role) SELECT id, ?, ? FROM people WHERE id = ?
         ON CONFLICT (person_id, space_id) DO UPDATE SET role = excluded.role
         WHERE excluded.role = 'administrator' OR ${anotherAdministrator}`,
      )
      .bind(space.id, role, id),
    endRequests(db, space, id),
    endPermissions(db, space, id),
    endImports(db, space, id),
  ]);
  return granted.meta.changes > 0;
}

/**
 * Ends the person's access and their permissions to take supplies there, and remembers that they had access. Changes nothing
 * if the space would lose its last administrator.
 */
export async function revokeAccess(db: D1Database, space: Space, personId: string) {
  const revocable = `access WHERE space_id = ? AND person_id = ? AND (role <> 'administrator' OR ${anotherAdministrator})`;
  await db.batch([
    db
      .prepare(`INSERT INTO former_access (person_id, space_id) SELECT person_id, space_id FROM ${revocable} ON CONFLICT DO NOTHING`)
      .bind(space.id, personId),
    db.prepare(`DELETE FROM ${revocable}`).bind(space.id, personId),
    endRequests(db, space, personId),
    endPermissions(db, space, personId),
    endImports(db, space, personId),
    db
      .prepare(
        `DELETE FROM supply_permissions
         WHERE taker_id = ?2 AND deposit_id IN (SELECT id FROM deposits WHERE stash_id = ?1)
           AND NOT EXISTS (SELECT 1 FROM access WHERE person_id = ?2 AND space_id = ?1)`,
      )
      .bind(space.id, personId),
  ]);
}

export async function hasAccess(db: D1Database, space: Space, personId: string) {
  return (await db.prepare("SELECT 1 FROM access WHERE space_id = ? AND person_id = ?").bind(space.id, personId).first()) !== null;
}
