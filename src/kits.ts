import { longestText, readText, type Change, type Item } from "./inventory";
import type { Person } from "./sessions";

export interface KitEntry {
  name: string;
  itemIds: string[];
}

export interface Kit extends KitEntry {
  id: string;
  /** The `change` of the form that last changed the kit, also by splitting an item in it. Empty when none has. */
  lastChange: string;
}

/** The usable content of a submitted kit form, or what its sender needs to correct. `items` is the owner's inventory. */
export function readKitEntry(form: Record<string, unknown>, items: Item[]): KitEntry | { problem: string } {
  const name = readText(form.name);
  if (!name) return { problem: `Give the kit a name of up to ${longestText} characters.` };
  const chosen = chosenItems(form);
  const itemIds = items.map(({ id }) => id).filter((id) => chosen.includes(id));
  if (itemIds.length < chosen.length) return { problem: "Choose items from your own inventory, each once." };
  return { name, itemIds };
}

/** What the kit form's checkboxes sent. Browsers send nothing when none is checked. */
export function chosenItems(form: Record<string, unknown>): unknown[] {
  return Array.isArray(form["items[]"]) ? form["items[]"] : [];
}

export async function listKits(db: D1Database, owner: Person) {
  const { results } = await db
    .prepare("SELECT id, name FROM kits WHERE owner_id = ? ORDER BY name COLLATE NOCASE, id")
    .bind(owner.id)
    .all<Pick<Kit, "id" | "name">>();
  return results;
}

/** null when the kit does not exist or belongs to someone else. */
export async function findKit(db: D1Database, owner: Person, id: string): Promise<Kit | null> {
  const kit = await db
    .prepare(
      `SELECT id, name, last_change AS lastChange, (SELECT json_group_array(item_id) FROM kit_items WHERE kit_id = kits.id) AS itemIds
       FROM kits WHERE id = ? AND owner_id = ?`,
    )
    .bind(id, owner.id)
    .first<Omit<Kit, "itemIds"> & { itemIds: string }>();
  return kit && { ...kit, itemIds: JSON.parse(kit.itemIds) };
}

/** Adding the same identifier again changes nothing, so a form that is sent twice makes one kit. */
export async function addKit(db: D1Database, owner: Person, id: string, { name, itemIds }: KitEntry) {
  await db.batch([
    db.prepare("INSERT INTO kits (id, owner_id, name) VALUES (?, ?, ?) ON CONFLICT (id) DO NOTHING").bind(id, owner.id, name),
    // changes() is 0 when the kit was already there.
    db
      .prepare("INSERT INTO kit_items (kit_id, item_id) SELECT ?, value FROM json_each(?) WHERE changes() = 1")
      .bind(id, JSON.stringify(itemIds)),
  ]);
}

/**
 * Returns false and changes nothing if the kit has changed since the form was opened, because the form would undo that
 * change. Sending the form twice finds its own change the second time.
 */
export async function editKit(db: D1Database, owner: Person, id: string, { name, itemIds }: KitEntry, { seen, change }: Change) {
  const saved = "(SELECT id FROM kits WHERE id = ? AND owner_id = ? AND last_change = ?)";
  const [update] = await db.batch([
    db
      .prepare("UPDATE kits SET name = ?, last_change = ? WHERE id = ? AND owner_id = ? AND last_change IN (?, ?)")
      .bind(name, change, id, owner.id, seen, change),
    db.prepare(`DELETE FROM kit_items WHERE kit_id = ${saved}`).bind(id, owner.id, change),
    db
      .prepare(`INSERT INTO kit_items (kit_id, item_id) SELECT kits.id, value FROM ${saved} AS kits, json_each(?)`)
      .bind(id, owner.id, change, JSON.stringify(itemIds)),
  ]);
  return update.meta.changes > 0;
}
