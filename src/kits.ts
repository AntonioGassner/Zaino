import { longestText, readText, type Item } from "./inventory";
import type { Person } from "./sessions";

export interface KitEntry {
  name: string;
  itemIds: string[];
}

export interface Kit extends KitEntry {
  id: string;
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
      `SELECT id, name, (SELECT json_group_array(item_id) FROM kit_items WHERE kit_id = kits.id) AS itemIds
       FROM kits WHERE id = ? AND owner_id = ?`,
    )
    .bind(id, owner.id)
    .first<{ id: string; name: string; itemIds: string }>();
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

export async function editKit(db: D1Database, owner: Person, id: string, { name, itemIds }: KitEntry) {
  const own = "(SELECT id FROM kits WHERE id = ? AND owner_id = ?)";
  await db.batch([
    db.prepare("UPDATE kits SET name = ? WHERE id = ? AND owner_id = ?").bind(name, id, owner.id),
    db.prepare(`DELETE FROM kit_items WHERE kit_id = ${own}`).bind(id, owner.id),
    db
      .prepare(`INSERT INTO kit_items (kit_id, item_id) SELECT kits.id, value FROM ${own} AS kits, json_each(?)`)
      .bind(id, owner.id, JSON.stringify(itemIds)),
  ]);
}
