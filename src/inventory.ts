import type { Env } from "./env";
import type { Person } from "./sessions";

export interface ItemDetails {
  name: string;
  /** null when nobody has recorded the weight. */
  weightGrams: number | null;
}

/** What someone entered in the item form. */
export interface ItemEntry extends ItemDetails {
  /** A JPEG image, or null when nobody chose one. */
  photo: ArrayBuffer | null;
}

export interface Item extends ItemDetails {
  id: string;
  /** null while the item has no photo. Keep it on the server, because it can open the photo without signing in. */
  photoKey: string | null;
}

export const longestName = 200;
export const heaviestGrams = 9_999_999;
const largestPhotoBytes = 10_000_000;

const itemColumns = "id, name, weight_grams AS weightGrams, photo_key AS photoKey";

/** The usable content of a submitted item form, or what its sender needs to correct. */
export async function readItemEntry(form: Record<string, unknown>): Promise<ItemEntry | { problem: string }> {
  const details = readItemDetails(form);
  if ("problem" in details) return details;
  const photo = await readPhoto(form.photo);
  return photo && "problem" in photo ? photo : { ...details, photo };
}

async function readPhoto(field: unknown): Promise<ArrayBuffer | { problem: string } | null> {
  // Browsers send a file without a name or content when nobody chose one, which Workers read as an empty text.
  if (field === undefined || field === "") return null;
  const photo = field instanceof File && field.size <= largestPhotoBytes ? await field.arrayBuffer() : null;
  return photo && isCompleteJpeg(new Uint8Array(photo)) ? photo : { problem: "Choose a JPEG photo of up to 10 MB." };
}

/** Whether the bytes start and end as a JPEG image does. Decoding every pixel is left to the browser that sends it. */
function isCompleteJpeg(bytes: Uint8Array) {
  return bytes.subarray(0, 3).toHex() === "ffd8ff" && bytes.subarray(-2).toHex() === "ffd9";
}

function readItemDetails(form: Record<string, unknown>): ItemDetails | { problem: string } {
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

export function withoutPhoto(items: Item[]) {
  return items.filter(({ photoKey }) => photoKey === null);
}

/** Adding the same identifier again changes nothing, so a form that is sent twice adds one item. */
export async function addItem(env: Env, owner: Person, id: string, { name, weightGrams, photo }: ItemEntry) {
  const photoKey = photo && (await storePhoto(env, photo));
  const { meta } = await env.DB.prepare(
    `INSERT INTO items (id, owner_id, name, weight_grams, photo_key) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT (id) DO NOTHING`,
  )
    .bind(id, owner.id, name, weightGrams, photoKey)
    .run();
  if (photoKey && meta.changes === 0) await env.PHOTOS.delete(photoKey);
}

/** null when the item does not exist or belongs to someone else. */
export async function findItem(db: D1Database, owner: Person, id: string) {
  return db.prepare(`SELECT ${itemColumns} FROM items WHERE id = ? AND owner_id = ?`).bind(id, owner.id).first<Item>();
}

/** Keeps the current photo unless the entry has another one, which then replaces it. */
export async function editItem(env: Env, owner: Person, id: string, { name, weightGrams, photo }: ItemEntry) {
  const photoKey = photo && (await storePhoto(env, photo));
  // One transaction, so that saving twice at once leaves no replaced photo behind.
  const [before] = await env.DB.batch<{ photoKey: string | null }>([
    env.DB.prepare("SELECT photo_key AS photoKey FROM items WHERE id = ? AND owner_id = ?").bind(id, owner.id),
    env.DB.prepare(
      "UPDATE items SET name = ?, weight_grams = ?, photo_key = coalesce(?, photo_key) WHERE id = ? AND owner_id = ?",
    ).bind(name, weightGrams, photoKey, id, owner.id),
  ]);
  const replaced = before.results[0].photoKey;
  if (photoKey && replaced) await env.PHOTOS.delete(replaced);
}

/** Every photo gets a new key, so a failed save never touches the current one. */
async function storePhoto(env: Env, photo: ArrayBuffer) {
  const key = crypto.randomUUID();
  await env.PHOTOS.put(key, photo);
  return key;
}
