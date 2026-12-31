import { parseArgs } from "node:util";
import { execute, quote } from "./local-database.ts";

/**
 * The statement that lets the person with this personal code take the supplies of the deposit, or ends that. It answers with
 * no row when there are no such supplies or no such person, or no permission to end.
 */
export function permitStatement(deposit: string, taker: string, end = false) {
  return end
    ? `DELETE FROM supply_permissions WHERE deposit_id = ${quote(deposit)} AND taker_id = ${quote(taker)} RETURNING deposit_id;`
    : `INSERT INTO supply_permissions (deposit_id, taker_id)
       SELECT deposits.id, people.id FROM deposits JOIN items ON items.id = item_id, people
       WHERE deposits.id = ${quote(deposit)} AND deposits.count > 0 AND fill IS NOT NULL AND people.id = ${quote(taker)}
       ON CONFLICT DO UPDATE SET taker_id = excluded.taker_id RETURNING deposit_id;`;
}

if (import.meta.main) {
  const options = { "persist-to": { type: "string" }, end: { type: "boolean" } } as const;
  const { values, positionals } = parseArgs({ allowPositionals: true, options });
  const [deposit, taker] = positionals;
  if (!deposit || !taker || positionals.length > 2) {
    console.error("Usage: npm run supply:permit -- [--end] <deposit, as at the end of its page's address> <taker's code>");
    process.exit(1);
  }
  const advice = "Nothing was changed. Check the deposit and the person's current code.";
  if (execute(permitStatement(deposit, taker, values.end), values["persist-to"], advice).length === 0) {
    console.error(advice);
    process.exit(1);
  }
  console.log(values.end ? "They have no permission for these supplies now." : "They can now take these supplies while they have a role in the stash.");
}
