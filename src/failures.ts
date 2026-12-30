/** A failure whose message is safe to log, because it quotes nothing private. */
export class LoggableFailure extends Error {}

/** The database starts its messages like this, and the photo storage writes "put: what went wrong (its code)". */
const ofStorage = /^D1_ERROR|^(get|put|delete): .* \(\d+\)$/;

/** What to log about a failure. Messages of other kinds can quote what someone typed, so only their kind is given. */
export function describeFailure(error: Error) {
  const isSafe = error instanceof LoggableFailure || ofStorage.test(error.message);
  const cause = isSafe ? error.message : error.name;
  const frames = error.stack?.match(/^\s+at .*$/gm) ?? [];
  return [cause, ...frames].join("\n");
}
