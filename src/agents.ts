import { hash, newToken, sessionSeconds, type Person } from "./sessions";

/** A program that reads and changes records through MCP as the person who connected it. */
export interface Agent {
  id: string;
  name: string;
  /** When it stops working, in seconds since 1970. */
  expiresAt: number;
}

/**
 * Connects an agent for as long as a phone stays signed in, and returns its key. The key opens no page, so an agent
 * cannot confirm its own requests. Returns null when the identifier is taken, as it is when a form is sent twice.
 */
export async function connectAgent(db: D1Database, person: Person, id: string, name: string) {
  const key = newToken();
  const [, added] = await db.batch([
    db.prepare("DELETE FROM agents WHERE expires_at <= unixepoch()"),
    db
      .prepare(
        `INSERT INTO agents (id, person_id, name, key_hash, expires_at) VALUES (?, ?, ?, ?, unixepoch() + ?)
         ON CONFLICT (id) DO NOTHING`,
      )
      .bind(id, person.id, name, await hash(key), sessionSeconds),
  ]);
  return added.meta.changes > 0 ? key : null;
}

export async function listAgents(db: D1Database, person: Person) {
  const { results } = await db
    .prepare(
      `SELECT id, name, expires_at AS expiresAt FROM agents
       WHERE person_id = ? AND expires_at > unixepoch() ORDER BY name COLLATE NOCASE, id`,
    )
    .bind(person.id)
    .all<Agent>();
  return results;
}

export async function disconnectAgent(db: D1Database, person: Person, id: string) {
  await db.prepare("DELETE FROM agents WHERE id = ? AND person_id = ?").bind(id, person.id).run();
}

/** Whether the agent has neither been disconnected nor become too old. */
export async function isConnected(db: D1Database, id: string) {
  return (await db.prepare("SELECT 1 FROM agents WHERE id = ? AND expires_at > unixepoch()").bind(id).first()) !== null;
}

/** The agent with this key and the person it acts for. null when the key is unknown, disconnected or too old. */
export async function findAgent(db: D1Database, key: string) {
  const agent = await db
    .prepare(
      `SELECT agents.id AS agentId, people.id, people.name FROM agents JOIN people ON people.id = agents.person_id
       WHERE key_hash = ? AND expires_at > unixepoch()`,
    )
    .bind(await hash(key))
    .first<Person & { agentId: string }>();
  if (!agent) return null;
  const { agentId, ...person } = agent;
  return { agentId, person };
}
