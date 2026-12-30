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
  const token = crypto.randomUUID() + crypto.randomUUID();
  await db.batch([
    db.prepare("DELETE FROM sessions WHERE expires_at <= unixepoch()"),
    db
      .prepare("INSERT INTO sessions (token_hash, person_id, expires_at) VALUES (?, ?, unixepoch() + ?)")
      .bind(await hash(token), person!.id, sessionSeconds), // The upsert always returns a row.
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

/** The database keeps only a hash, so reading it does not let anyone resume a session. */
async function hash(token: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return new Uint8Array(digest).toHex();
}
