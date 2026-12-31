import type { Identity } from "./identity";

export const sessionSeconds = 30 * 24 * 60 * 60;

export interface Person {
  id: string;
  name: string;
}

/** Signs in the person with this identity, remembering them if they are new, and returns their session token. */
export async function openSession(db: D1Database, { issuer, subject, name }: Identity) {
  const person = await db
    .prepare(
      `INSERT INTO people (id, issuer, subject, name) VALUES (?, ?, ?, ?)
       ON CONFLICT (issuer, subject) DO UPDATE SET name = excluded.name
       RETURNING id`,
    )
    .bind(crypto.randomUUID(), issuer, subject, name)
    .first<{ id: string }>();
  const { id } = person!; // The upsert always returns a row.
  const token = newToken();
  await db.batch([
    db.prepare("INSERT INTO spaces (id, kind) VALUES (?, 'personal') ON CONFLICT DO NOTHING").bind(id),
    db.prepare("INSERT INTO access (person_id, space_id, role) VALUES (?1, ?1, 'owner') ON CONFLICT DO NOTHING").bind(id),
    db.prepare("DELETE FROM sessions WHERE expires_at <= unixepoch()"),
    db
      .prepare("INSERT INTO sessions (token_hash, person_id, expires_at) VALUES (?, ?, unixepoch() + ?)")
      .bind(await hash(token), id, sessionSeconds),
  ]);
  return token;
}

export async function findSignedInPerson(db: D1Database, token: string) {
  return db
    .prepare(
      `SELECT people.id, people.name FROM sessions JOIN people ON people.id = sessions.person_id
       WHERE token_hash = ? AND expires_at > unixepoch()`,
    )
    .bind(await hash(token))
    .first<Person>();
}

export async function closeSession(db: D1Database, token: string) {
  await db.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(await hash(token)).run();
}

export const newToken = () => crypto.randomUUID() + crypto.randomUUID();

/** The database keeps only a hash, so reading it does not let anyone resume a session or act as an agent. */
export async function hash(token: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return new Uint8Array(digest).toHex();
}
