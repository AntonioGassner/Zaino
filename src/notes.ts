import { longestText, readText, type Change } from "./inventory";
import type { Space } from "./spaces";

export interface NoteEntry {
  /** Whom to ask. */
  lender: string;
  /** What they may lend. */
  gear: string;
}

export interface LenderNote extends NoteEntry {
  id: string;
  /** The `change` of the form that last changed the note, or empty when none has. */
  lastChange: string;
}

const noteColumns = "id, lender, gear, last_change AS lastChange";

/** The usable content of a submitted note form, or what its sender needs to correct. */
export function readNoteEntry(form: Record<string, unknown>): NoteEntry | { problem: string } {
  const lender = readText(form.lender);
  const gear = readText(form.gear);
  return lender && gear ? { lender, gear } : { problem: `Say whom to ask and for what, each in up to ${longestText} characters.` };
}

export async function listNotes(db: D1Database, owner: Space) {
  const { results } = await db
    .prepare(`SELECT ${noteColumns} FROM lender_notes WHERE owner_id = ? ORDER BY lender COLLATE NOCASE, id`)
    .bind(owner.id)
    .all<LenderNote>();
  return results;
}

/** null when the note does not exist or belongs to another owner. */
export async function findNote(db: D1Database, owner: Space, id: string) {
  return db.prepare(`SELECT ${noteColumns} FROM lender_notes WHERE id = ? AND owner_id = ?`).bind(id, owner.id).first<LenderNote>();
}

/** Adding the same identifier again changes nothing, so a form that is sent twice adds one note. */
export async function addNote(db: D1Database, owner: Space, id: string, { lender, gear }: NoteEntry) {
  await db
    .prepare("INSERT INTO lender_notes (id, owner_id, lender, gear) VALUES (?, ?, ?, ?) ON CONFLICT (id) DO NOTHING")
    .bind(id, owner.id, lender, gear)
    .run();
}

/** Returns false and changes nothing if the note has changed since the form was opened, as `editItem` does. */
export async function editNote(db: D1Database, owner: Space, id: string, { lender, gear }: NoteEntry, { seen, change }: Change) {
  const { meta } = await db
    .prepare("UPDATE lender_notes SET lender = ?, gear = ?, last_change = ? WHERE id = ? AND owner_id = ? AND last_change IN (?, ?)")
    .bind(lender, gear, change, id, owner.id, seen, change)
    .run();
  return meta.changes > 0;
}
