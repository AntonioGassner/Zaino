import type { Person } from "./sessions";

export interface ItemDetails {
  name: string;
  /** null when nobody has recorded the weight. */
  weightGrams: number | null;
}

export interface Item extends ItemDetails {
  id: string;
}

export const longestName = 200;
export const heaviestGrams = 9_999_999;

const itemColumns = "id, name, weight_grams AS weightGrams";

/** The details someone typed into the item form, or what they need to correct. */
export function readItemDetails(form: Record<string, unknown>): ItemDetails | { problem: string } {
  const name = typeof form.name === "string" ? form.name.trim() : "";
  if (!name || name.length > longestName) {
    return { problem: `Give the item a name of up to ${longestName} characters.` };
  }
  const weight = typeof form.weight === "string" ? form.weight.trim() : undefined;
  if (weight === "") return { name, weightGrams: null };
  const weightGrams = /^\d+$/.test(weight ?? "") ? Number(weight) : 0;
  if (weightGrams < 1 || weightGrams > heaviestGrams) {
    return { problem: `Give the weight in whole grams up to ${heaviestGrams}, or leave it empty if you don't know it.` };
  }
  return { name, weightGrams };
}

/** Whether this is an identifier as the add form creates them. */
export function isItemId(id: unknown): id is string {
  return typeof id === "string" && /^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/.test(id);
}

export async function listItems(db: D1Database, owner: Person) {
  const { results } = await db
    .prepare(`SELECT ${itemColumns} FROM items WHERE owner_id = ? ORDER BY name COLLATE NOCASE, id`)
    .bind(owner.id)
    .all<Item>();
  return results;
}

/** Adding the same identifier again changes nothing, so a form that is sent twice adds one item. */
export async function addItem(db: D1Database, owner: Person, id: string, { name, weightGrams }: ItemDetails) {
  await db
    .prepare("INSERT INTO items (id, owner_id, name, weight_grams) VALUES (?, ?, ?, ?) ON CONFLICT (id) DO NOTHING")
    .bind(id, owner.id, name, weightGrams)
    .run();
}

/** null when the item does not exist or belongs to someone else. */
export async function findItem(db: D1Database, owner: Person, id: string) {
  return db.prepare(`SELECT ${itemColumns} FROM items WHERE id = ? AND owner_id = ?`).bind(id, owner.id).first<Item>();
}

export async function editItem(db: D1Database, owner: Person, id: string, { name, weightGrams }: ItemDetails) {
  await db
    .prepare("UPDATE items SET name = ?, weight_grams = ? WHERE id = ? AND owner_id = ?")
    .bind(name, weightGrams, id, owner.id)
    .run();
}
