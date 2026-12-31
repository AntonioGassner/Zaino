import { spawnSync } from "node:child_process";

/**
 * Runs the statements on the local database as one transaction, and returns the rows that the last one answers with. Ends the
 * program with `advice` if they fail.
 */
export function execute(statements: string, persistTo: string | undefined, advice: string): unknown[] {
  const state = persistTo ? ["--persist-to", persistTo] : [];
  const { status, stdout, stderr } = spawnSync(
    process.execPath,
    ["node_modules/wrangler/bin/wrangler.js", "d1", "execute", "zaino", "--local", ...state, "--json", "--command", statements],
    { encoding: "utf8" },
  );
  if (status !== 0) {
    console.error(`${stdout}${stderr}\n${advice}`);
    process.exit(1);
  }
  return JSON.parse(stdout).at(-1).results;
}

/** The text as SQL. */
export const quote = (text: string) => `'${text.replaceAll("'", "''")}'`;
