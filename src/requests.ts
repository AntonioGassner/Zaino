import { applyImport, decide, importGone, openImports, type Choices, type Decision, type OpenImport } from "./imports";
import { correctOwner, findItems, type Item } from "./inventory";
import type { Person } from "./sessions";
import {
  findCandidates,
  grantAccess,
  hasAccess,
  isAdministeredAssociation,
  listSharedSpaces,
  needsAdministrator,
  nobodyHasCode,
  nothingToSee,
  onlyAdministrators,
  personalSpace,
  revokeAccess,
  type Candidate,
  type SharedRole,
  type Space,
} from "./spaces";

/**
 * A change that agents can only ask for. Which changes these are is provisional. It names records by their identifiers,
 * so that the request always shows what its person can see now.
 */
export type SensitiveChange =
  | { kind: "grant"; space: string; person: string; role: SharedRole }
  | { kind: "revoke"; space: string; person: string }
  /** `owner` is the right one, and `version` the item's `lastChange` when the agent read it. */
  | { kind: "owner"; item: string; version: string; owner: string }
  /** `import` is the list for one inventory, with what the agent chose from its preview. */
  | ({ kind: "import"; import: string } & Choices);

/** The change with its records as they are now. */
type OpenChange =
  | { kind: "grant"; space: Space; candidate: Candidate; role: SharedRole }
  | { kind: "revoke"; space: Space; candidate: Candidate }
  | { kind: "owner"; item: Item; owner: Space; right: Space }
  | { kind: "import"; plan: OpenImport; choices: Choices; decisions: Decision[] };

/** `agent` is the name of the one that asks. */
export type OpenRequest = OpenChange & { id: string; agent: string };

/** Leaves the change for the person to confirm. Asking for the same change again adds nothing. */
export async function requestChange(db: D1Database, person: Person, agentId: string, change: SensitiveChange) {
  const [open] = await openChanges(db, person, [change]);
  if ("problem" in open) return open;
  await db
    .prepare("INSERT INTO agent_requests (id, agent_id, change) VALUES (?, ?, ?) ON CONFLICT (agent_id, change) DO NOTHING")
    .bind(crypto.randomUUID(), agentId, JSON.stringify(change))
    .run();
  return null;
}

/** The requests that the person can confirm now. The others end, so that they cannot come back later. */
export async function listRequests(db: D1Database, person: Person): Promise<OpenRequest[]> {
  const { results } = await db
    .prepare(
      `SELECT agent_requests.id, agents.name AS agent, change FROM agent_requests JOIN agents ON agents.id = agent_id
       WHERE person_id = ? AND expires_at > unixepoch() ORDER BY agent_requests.rowid`,
    )
    .bind(person.id)
    .all<{ id: string; agent: string; change: string }>();
  const changes = await openChanges(db, person, results.map(({ change }) => JSON.parse(change)));
  const requests = results.flatMap(({ id, agent }, index) => {
    const open = changes[index];
    return "problem" in open ? [] : [{ id, agent, ...open }];
  });
  if (requests.length < results.length) {
    const ended = results.map(({ id }) => id).filter((id) => !requests.some((request) => request.id === id));
    await db.prepare("DELETE FROM agent_requests WHERE id IN (SELECT value FROM json_each(?))").bind(JSON.stringify(ended)).run();
  }
  return requests;
}

/**
 * Ends the request, so that it can be answered once. Returns null when the person has no such request. Otherwise
 * `carryOut` makes the change with what the person may do now, or returns a problem and changes nothing.
 */
export async function takeRequest(db: D1Database, person: Person, id: string) {
  const request = await db
    .prepare(
      `DELETE FROM agent_requests WHERE id = ? AND agent_id IN (SELECT id FROM agents WHERE person_id = ? AND expires_at > unixepoch())
       RETURNING change`,
    )
    .bind(id, person.id)
    .first<{ change: string }>();
  return request && { carryOut: () => carryOut(db, person, id, JSON.parse(request.change)) };
}

async function carryOut(db: D1Database, person: Person, id: string, change: SensitiveChange) {
  const [open] = await openChanges(db, person, [change]);
  if ("problem" in open) return open;
  if (open.kind === "import") return applyImport(db, open.plan, open.decisions);
  if (open.kind === "owner") {
    const { item, owner, right } = open;
    const isCorrected = await correctOwner(db, owner, item.id, right, { seen: item.lastChange, change: id });
    return isCorrected ? null : { problem: itemChanged };
  }
  const { space, candidate } = open;
  if (open.kind === "grant") {
    const isGranted = await grantAccess(db, space, { id: candidate.id, role: open.role });
    return isGranted ? null : { problem: needsAdministrator(space) };
  }
  await revokeAccess(db, space, candidate.id);
  return (await hasAccess(db, space, candidate.id)) ? { problem: needsAdministrator(space) } : null;
}

/** Finds the records of each change, or says why the person cannot make it now. */
async function openChanges(db: D1Database, person: Person, changes: SensitiveChange[]) {
  const spaces = [personalSpace(person), ...(await listSharedSpaces(db, person))];
  const [items, candidates, plans] = await Promise.all([
    findItems(db, spaces, changes.flatMap((change) => (change.kind === "owner" ? change.item : []))),
    findCandidates(db, changes.filter((change) => change.kind === "grant" || change.kind === "revoke")),
    openImports(db, person, changes.flatMap((change) => (change.kind === "import" ? change.import : []))),
  ]);
  return changes.map((change) =>
    change.kind === "import"
      ? openImportChange(change, plans.find(({ id }) => id === change.import))
      : openChange(change, spaces, items, candidates),
  );
}

function openImportChange(choices: Choices, plan?: OpenImport): OpenChange | { problem: string } {
  if (!plan) return { problem: importGone };
  const decided = decide(plan, choices);
  return "problem" in decided ? decided : { kind: "import", plan, choices, ...decided };
}

function openChange(
  change: Exclude<SensitiveChange, { kind: "import" }>,
  spaces: Space[],
  items: Awaited<ReturnType<typeof findItems>>,
  candidates: Candidate[],
): OpenChange | { problem: string } {
  if (change.kind === "owner") {
    const item = items.find(({ id }) => id === change.item);
    const owner = spaces.find(({ id }) => id === item?.ownerId);
    if (!item || !owner) return { problem: nothingToSee };
    if (owner.role !== "administrator") return { problem: onlyAdministrators };
    const right = spaces.find((space) => isAdministeredAssociation(space) && space.id === change.owner && space !== owner);
    // The same answer whether or not there is such an owner.
    if (!right) return { problem: "Choose another association that you administer." };
    return item.lastChange === change.version ? { kind: "owner", item, owner, right } : { problem: itemChanged };
  }
  const space = spaces.find(({ id }) => id === change.space);
  if (!space) return { problem: nothingToSee };
  if (space.role !== "administrator") return { problem: onlyAdministrators };
  const candidate = candidates.find(({ id, space }) => id === change.person && space === change.space);
  if (!candidate) return { problem: nobodyHasCode };
  if (change.kind === "grant") return { kind: "grant", space, candidate, role: change.role };
  return candidate.role ? { kind: "revoke", space, candidate } : { problem: "This person has no access that could be revoked." };
}

const itemChanged = "Nothing was changed, because the item changed after the agent read it. The agent has to read it again.";
