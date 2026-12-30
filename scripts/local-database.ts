import { spawnSync } from "node:child_process";

/** Runs the statements on the local database as one transaction. Ends the program with `advice` if they fail. */
export function execute(statements: string, persistTo: string | undefined, advice: string) {
  const state = persistTo ? ["--persist-to", persistTo] : [];
  const { status, stdout, stderr } = spawnSync(
    process.execPath,
    ["node_modules/wrangler/bin/wrangler.js", "d1", "execute", "zaino", "--local", ...state, "--command", statements],
    { encoding: "utf8" },
  );
  if (status !== 0) {
    console.error(`${stdout}${stderr}\n${advice}`);
    process.exit(1);
  }
}

/** The text as SQL. */
export const quote = (text: string) => `'${text.replaceAll("'", "''")}'`;
