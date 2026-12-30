import { randomUUID } from "node:crypto";
import { parseArgs } from "node:util";
import { execute, quote } from "./local-database.ts";

/** The statements that add an association or a stash with its first administrators, named by their personal codes. */
export function spaceStatements(id: string, kind: string, name: string, administrators: string[]) {
  const access = administrators.map((code) => `(${quote(code)}, ${quote(id)}, 'administrator')`);
  return (
    `INSERT INTO spaces (id, kind, name) VALUES (${quote(id)}, ${quote(kind)}, ${quote(name)}); ` +
    `INSERT INTO access (person_id, space_id, role) VALUES ${access.join(", ")};`
  );
}

if (import.meta.main) {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { "persist-to": { type: "string" } } });
  const [kind = "", name = "", ...administrators] = positionals;
  if (!["association", "stash"].includes(kind) || !name.trim() || administrators.length === 0) {
    console.error('Usage: npm run space:add -- association|stash "Name" <administrator\'s code> [<another code> ...]');
    process.exit(1);
  }
  const statements = spaceStatements(randomUUID(), kind, name.trim(), administrators);
  // An unknown code leaves no space without administrators.
  execute(statements, values["persist-to"], "Nothing was added. Each administrator has to sign in once and give you their current code.");
  console.log(`Added the ${kind} "${name.trim()}". Its administrators now find it under "Associations and stashes".`);
}
