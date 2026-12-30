import { createMcpHandler, McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { isConnected } from "./agents";
import type { Env } from "./env";
import { describeFailure } from "./failures";
import {
  addItem,
  availability,
  changeCondition,
  conditions,
  confirmSighting,
  countProblem,
  editItem,
  findItem,
  heaviestGrams,
  highestCount,
  holderOf,
  listItems,
  longestText,
  onHand,
  openPhoto,
  splitItem,
  totalWeight,
  type Item,
  type ItemEntry,
  type Loan,
} from "./inventory";
import { readJpeg } from "./jpeg";
import { addKit, editKit, findKit, listKits, readKitEntry } from "./kits";
import {
  addBorrowed,
  findBorrowed,
  groupByHolder,
  handOver,
  lend,
  listBorrowed,
  listSides,
  onlyReturn,
  readBorrower,
  readNextHolder,
  returnLoan,
  unresolved,
  type BorrowedGear,
} from "./loans";
import { addNote, editNote, findNote, listNotes, readNoteEntry, type LenderNote } from "./notes";
import { requestChange, type SensitiveChange } from "./requests";
import type { Person } from "./sessions";
import {
  canManage,
  findOwner,
  findSpace,
  listMembers,
  listSharedSpaces,
  nothingToSee,
  onlyAdministrators,
  personalSpace,
  sharedRoles,
  type OwnedTable,
  type Space,
} from "./spaces";

/** Answers a tool call with the reason why nothing was read or changed. */
class Refused extends Error {}

/** The longest side in pixels that public/photo.js leaves, so that photos from agents are as light as those from phones. */
const longestPhotoSide = 1280;

const fact = z.string().trim().min(1).max(longestText).nullable();
const condition = z.enum(conditions).nullable().describe("null when it is unknown");
const distinction = fact.describe("What sets the pieces apart from similar gear, such as '60 m, dynamic'");
const itemFields = {
  name: z.string().trim().min(1).max(longestText),
  count: z.int().min(1).max(highestCount).describe("How many identical pieces the item stands for"),
  weightGrams: z.int().min(1).max(heaviestGrams).nullable().describe("The weight of one piece. null when it is unknown, never 0."),
  distinction,
  condition,
  heldByOwner: z
    .boolean()
    .describe("Whether the owner has the pieces that are not lent. Only for the person's own items. false when it is unknown."),
  location: fact.describe("Where the pieces that are not lent are. null when it is unknown."),
};
const kitItems = z.array(z.string()).describe("The identifiers of all the items in the kit, each once");
const version = z.string().describe("The version of the record that you read last. An older one changes nothing.");

/** Answers one MCP request from an agent, which can do in Zaino what its person can and nothing else. */
export function serveAgent(request: Request, env: Env, person: Person, agentId: string) {
  const confirmAt = new URL("/agents", request.url);
  const onerror = (error: Error) => console.error(describeFailure(error));
  return createMcpHandler(() => createServer(env, person, agentId, confirmAt), { onerror }).fetch(request);
}

/** `confirmAt` is the page where the person answers the agent's requests. */
function createServer(env: Env, person: Person, agentId: string, confirmAt: URL) {
  const { DB: db } = env;
  const server = new McpServer({ name: "zaino", version: "1.0.0" }, { instructions });

  /** The agent has to send exactly the `fields`, so a misspelled one is reported and not ignored. */
  function addTool<Fields extends z.ZodRawShape>(
    name: string,
    description: string,
    fields: Fields,
    run: (input: z.output<z.ZodObject<Fields, z.core.$strict>>) => Promise<unknown>,
  ) {
    server.registerTool(name, { description, inputSchema: z.strictObject(fields) }, async (input) => {
      try {
        // A call can take long to arrive, and the agent may be disconnected meanwhile.
        if (!(await isConnected(db, agentId))) refuse("This agent is no longer connected.");
        const answer = await run(input);
        if (answer instanceof ArrayBuffer) {
          return { content: [{ type: "image", mimeType: "image/jpeg", data: new Uint8Array(answer).toBase64() }] };
        }
        return { content: [{ type: "text", text: JSON.stringify(answer) }] };
      } catch (error) {
        if (error instanceof Refused) throw error;
        console.error(describeFailure(error as Error)); // Neither Zaino nor its libraries throw anything else.
        // The message can quote what the agent sent.
        throw new Refused("Something went wrong. Read the record again before you retry.");
      }
    });
  }

  /** The inventory that the record belongs to. */
  const ownerOf = async (table: OwnedTable, id: string) => (await findOwner(db, person, table, id)) ?? refuse(nothingToSee);

  async function openInventory(id: string) {
    const space = await findSpace(db, person, id);
    return !space || space.kind === "stash" ? refuse(nothingToSee) : space;
  }

  async function readItem(owner: Space, id: string) {
    return describeItem(owner, (await findItem(db, owner, id)) ?? refuse(nothingToSee));
  }

  /** Changes these facts of the item and keeps the others. */
  async function updateItem(id: string, version: string, changes: Partial<ItemEntry>) {
    const owner = toManage(await ownerOf("items", id));
    const item = await findItem(db, owner, id);
    if (item?.lastChange !== version) refuse(changedSince("item"));
    const entry = { ...item, heldByOwner: item.holder !== null, photo: null, ...changes };
    refuseHolder(owner, entry);
    const problem = countProblem(item, entry.count);
    if (problem) refuse(problem);
    if (!(await editItem(env, owner, id, entry, changeOf(version)))) refuse(changedSince("item"));
    return readItem(owner, id);
  }

  async function readKit(owner: Space, id: string) {
    const kit = (await findKit(db, owner, id))!; // Nothing removes kits.
    const packed = (await listItems(db, owner)).filter((item) => kit.itemIds.includes(item.id));
    return { id, owner: owner.name, name: kit.name, version: kit.lastChange, ...describeItems(owner, packed) };
  }

  async function readNote(owner: Space, id: string) {
    return describeNote((await findNote(db, owner, id))!); // Nothing removes notes.
  }

  async function askFor(change: SensitiveChange) {
    const refusal = await requestChange(db, person, agentId, change);
    if (refusal) refuse(refusal.problem);
    return `Nothing has changed yet. ${person.name} has to confirm this at ${confirmAt} first.`;
  }

  addTool(
    "list_spaces",
    "Lists the person's own inventory and the associations and stashes that they can access, with their role in each.",
    {},
    async () => [personalSpace(person), ...(await listSharedSpaces(db, person))],
  );

  addTool(
    "list_items",
    "Lists every item in a personal or an association's inventory, with the total of the known weights and how many are missing.",
    { space: z.string() },
    async ({ space }) => {
      const owner = await openInventory(space);
      return describeItems(owner, await listItems(db, owner));
    },
  );

  addTool("read_item", "Reads one item.", { item: z.string() }, async ({ item }) => readItem(await ownerOf("items", item), item));

  addTool("read_photo", "Shows the photo of an item.", { item: z.string() }, async ({ item }) => {
    const owner = await ownerOf("items", item);
    const photo = await openPhoto(env, () => findItem(db, owner, item));
    return photo ? photo.arrayBuffer() : refuse("This item has no photo.");
  });

  addTool(
    "add_item",
    "Adds an item to an inventory. Calling it twice adds two. What you leave out is recorded as unknown, and count as 1.",
    { space: z.string(), ...z.object(itemFields).partial().shape, name: itemFields.name },
    async ({ space, ...facts }) => {
      const owner = toManage(await openInventory(space));
      const unknown = { count: 1, weightGrams: null, distinction: null, condition: null, heldByOwner: false, location: null };
      const entry = { ...unknown, photo: null, ...facts };
      refuseHolder(owner, entry);
      const id = crypto.randomUUID();
      await addItem(env, owner, id, entry);
      return readItem(owner, id);
    },
  );

  addTool(
    "update_item",
    "Changes facts about an item. What you leave out stays as it is.",
    { item: z.string(), version, ...z.object(itemFields).partial().shape },
    async ({ item, version, ...changes }) => updateItem(item, version, changes),
  );

  addTool(
    "set_photo",
    "Gives an item a photo. It replaces the current one, which cannot be brought back.",
    {
      item: z.string(),
      version,
      jpeg: z.base64().describe(`A JPEG image of at most ${longestPhotoSide} pixels on its longest side, without details such as Exif`),
    },
    async ({ item, version, jpeg }) => {
      const photo = Uint8Array.fromBase64(jpeg);
      const picture = readJpeg(photo);
      if (!picture) refuse("Send a JPEG photo.");
      if (picture.longestSide > longestPhotoSide || picture.hasExtras) {
        refuse(
          `Reduce the photo to at most ${longestPhotoSide} pixels on its longest side and remove everything but the picture, such as where it was taken.`,
        );
      }
      return updateItem(item, version, { photo: photo.buffer });
    },
  );

  addTool(
    "change_condition",
    "Changes the condition of all pieces of an item, and nothing else about it.",
    { item: z.string(), version, condition },
    async ({ item, version, condition }) => {
      const owner = await ownerOf("items", item);
      if (!(await changeCondition(db, owner, item, condition, changeOf(version)))) refuse(changedSince("item"));
      return readItem(owner, item);
    },
  );

  addTool(
    "confirm_sighting",
    "Records that someone has just seen the item and that its details are right. Use it only when the person says so.",
    { item: z.string(), version },
    async ({ item, version }) => {
      const owner = await ownerOf("items", item);
      if (!(await confirmSighting(db, owner, item, version))) refuse(changedSince("item"));
      return readItem(owner, item);
    },
  );

  addTool(
    "split_item",
    "Makes some of an item's pieces an item of their own, in the same kits, for example when one of them is worn.",
    { item: z.string(), version, pieces: itemFields.count, distinction: distinction.optional(), condition: condition.optional() },
    async ({ item, version, pieces, ...difference }) => {
      const owner = toManage(await ownerOf("items", item));
      const whole = (await findItem(db, owner, item)) ?? refuse(nothingToSee);
      const newId = crypto.randomUUID();
      await splitItem(env, owner, item, { ...whole, ...difference, newId, pieces, seen: version });
      const split = await findItem(db, owner, newId);
      if (!split) refuse("Nothing was split. Either the item changed after you read it, or no piece would have stayed, or too few are on hand. Read it again.");
      return describeItem(owner, split);
    },
  );

  const recipient = {
    person: z.string().trim().optional().describe("The personal code that whoever takes it sees in Zaino"),
    name: z.string().optional().describe("Their name instead, if they have no account"),
  };

  addTool(
    "list_lent",
    "Lists the lent gear of a person or an association by who has it.",
    { space: z.string() },
    async ({ space }) =>
      groupByHolder(await listItems(db, await openInventory(space))).map(({ holder, lent }) => ({
        holder,
        gear: lent.map(({ item, loan }) => ({ item: item.id, name: item.name, ...describeLoan(loan) })),
      })),
  );

  addTool(
    "lend_item",
    "Records that someone took some of an item's pieces. The owner stays the same, and a loan has no time limit.",
    { item: z.string(), version, pieces: itemFields.count, ...recipient },
    async ({ item, version, pieces, ...form }) => {
      const owner = toManage(await ownerOf("items", item));
      const borrower = usable(await readBorrower(db, owner, form));
      if (!(await lend(db, owner, item, { newId: crypto.randomUUID(), pieces, seen: version, recipient: borrower }))) {
        refuse("Nothing was lent. Either the item changed after you read it, or fewer pieces are on hand. Read it again.");
      }
      return readItem(owner, item);
    },
  );

  addTool("list_borrowed", "Lists the gear that the person has and others own.", {}, async () =>
    (await listBorrowed(db, person)).map(describeBorrowed),
  );

  addTool("read_borrowed_photo", "Shows the photo of borrowed gear.", { loan: z.string() }, async ({ loan }) => {
    const photo = await openPhoto(env, () => findBorrowed(db, person, loan));
    return photo ? photo.arrayBuffer() : refuse(nothingToSee);
  });

  addTool(
    "add_borrowed",
    "Records gear that the person borrowed from someone without an account. Calling it twice records two loans.",
    { name: itemFields.name, count: itemFields.count, owner: itemFields.name.describe("The name of the owner") },
    async ({ name, count, owner }) => {
      const id = crypto.randomUUID();
      await addBorrowed(db, person, id, { gear: name, count, owner });
      return describeBorrowed((await findBorrowed(db, person, id))!); // It was added just now.
    },
  );

  addTool(
    "hand_over",
    "Records that the person gave borrowed gear to someone else, who is then responsible for its care and return.",
    { loan: z.string(), version, ...recipient },
    async ({ loan, version, ...form }) => {
      const borrowed = (await findBorrowed(db, person, loan)) ?? refuse(nothingToSee);
      if (borrowed.isReturnOnly) refuse(onlyReturn(borrowed));
      const nextHolder = usable(await readNextHolder(db, person, form, borrowed));
      if (!(await handOver(db, person, loan, nextHolder, changeOf(version)))) refuse(loanChanged);
      return "Handed over. The person no longer sees this loan as theirs.";
    },
  );

  addTool(
    "return_loan",
    "Records that the owner has lent gear again. Its holder and its owner can both do this.",
    { loan: z.string(), version },
    async ({ loan, version }) => {
      const sides = await listSides(db, person, loan);
      if (sides.length === 0) refuse(nothingToSee);
      const side = sides.find(canManage) ?? refuse(onlyAdministrators);
      if (!(await returnLoan(db, side, loan, changeOf(version)))) refuse(loanChanged);
      return "Returned. The loan is closed.";
    },
  );

  addTool("list_kits", "Lists the kits of an inventory.", { space: z.string() }, async ({ space }) =>
    listKits(db, await openInventory(space)),
  );

  addTool("read_kit", "Reads a kit with the items in it.", { kit: z.string() }, async ({ kit }) =>
    readKit(await ownerOf("kits", kit), kit),
  );

  addTool(
    "add_kit",
    "Makes a kit of items that are already in the same inventory. An item can be in several kits. Calling it twice makes two.",
    { space: z.string(), name: z.string(), items: kitItems },
    async ({ space, name, items }) => {
      const owner = toManage(await openInventory(space));
      const id = crypto.randomUUID();
      await addKit(db, owner, id, usable(readKitEntry({ name, "items[]": items }, await listItems(db, owner))));
      return readKit(owner, id);
    },
  );

  addTool(
    "update_kit",
    "Changes the name of a kit and what is in it. The items themselves stay in the inventory.",
    { kit: z.string(), version, name: z.string(), items: kitItems },
    async ({ kit, version, name, items }) => {
      const owner = toManage(await ownerOf("kits", kit));
      const entry = usable(readKitEntry({ name, "items[]": items }, await listItems(db, owner)));
      if (!(await editKit(db, owner, kit, entry, changeOf(version)))) refuse(changedSince("kit"));
      return readKit(owner, kit);
    },
  );

  addTool(
    "list_notes",
    "Lists the lender notes of a person or an association. They say whom to ask for gear, which nobody has promised.",
    { space: z.string() },
    async ({ space }) => (await listNotes(db, await openInventory(space))).map(describeNote),
  );

  const noteFields = { lender: z.string().describe("Whom to ask"), gear: z.string().describe("What they may lend") };

  addTool(
    "add_note",
    "Adds a lender note. Everyone with access to an association can read its notes. Calling it twice adds two.",
    { space: z.string(), ...noteFields },
    async ({ space, ...note }) => {
      const owner = toManage(await openInventory(space));
      const id = crypto.randomUUID();
      await addNote(db, owner, id, usable(readNoteEntry(note)));
      return readNote(owner, id);
    },
  );

  addTool("update_note", "Changes a lender note.", { note: z.string(), version, ...noteFields }, async ({ note, version, ...changes }) => {
    const owner = toManage(await ownerOf("lender_notes", note));
    if (!(await editNote(db, owner, note, usable(readNoteEntry(changes)), changeOf(version)))) refuse(changedSince("note"));
    return readNote(owner, note);
  });

  addTool(
    "list_members",
    "Lists who has access to an association or a stash. Only for its administrators.",
    { space: z.string() },
    async ({ space }) => {
      const opened = (await findSpace(db, person, space)) ?? refuse(nothingToSee);
      return opened.role === "administrator" ? listMembers(db, opened) : refuse(onlyAdministrators);
    },
  );

  const personalCode = z.string().trim().describe("The personal code that the other person sees in Zaino");

  addTool(
    "grant_access",
    "Asks the person to confirm that someone gets this role in an association or a stash, also when they have another one now.",
    { space: z.string(), person: personalCode, role: z.enum(sharedRoles) },
    async (grant) => askFor({ kind: "grant", ...grant }),
  );

  addTool(
    "revoke_access",
    "Asks the person to confirm that someone loses their access to an association or a stash.",
    { space: z.string(), person: personalCode },
    async (revocation) => askFor({ kind: "revoke", ...revocation }),
  );

  addTool(
    "correct_owner",
    "Asks the person to confirm that an item recorded under one association belongs to another one that they administer too.",
    { item: z.string(), version, owner: z.string().describe("The identifier of the right association") },
    async (correction) => askFor({ kind: "owner", ...correction }),
  );

  return server;
}

const instructions = `Zaino records the gear of people and associations. You act for one person and can do what they can.
Every record has a version. Send the one you read last when you change the record.
Only the person can confirm changes of access and of an item's owner, in Zaino itself. Tell them where, and read the record again to see whether they did.`;

function refuse(reason: string): never {
  throw new Refused(reason);
}

const toManage = (space: Space) => (canManage(space) ? space : refuse(onlyAdministrators));

function refuseHolder(owner: Space, { heldByOwner }: Pick<ItemEntry, "heldByOwner">) {
  if (heldByOwner && owner.kind !== "personal") refuse("Only a person can have an item, so leave heldByOwner false here.");
}

const usable = <Entry extends object>(entry: Entry | { problem: string }) => ("problem" in entry ? refuse(entry.problem) : entry);

const changeOf = (version: string) => ({ seen: version, change: crypto.randomUUID() });

const changedSince = (record: "item" | "kit" | "note" | "loan") =>
  `Nothing was saved, because the ${record} changed after you read it. Read it again.`;

const loanChanged = `${changedSince("loan")} ${unresolved}`;

function describeItems(owner: Space, items: Item[]) {
  return { ...totalWeight(items), items: items.map((item) => describeItem(owner, item)) };
}

/** What an agent sees of an item. The key of its photo stays on the server. */
function describeItem(owner: Space, item: Item) {
  const { photoKey, lastCheckedAt, lastChange, loans, ...facts } = item;
  return {
    ...facts,
    owner: owner.name,
    holder: holderOf(item),
    onHand: onHand(item),
    loans: loans.map(describeLoan),
    availability: availability(item),
    lastChecked: lastCheckedAt && moment(lastCheckedAt),
    hasPhoto: photoKey !== null,
    version: lastChange,
  };
}

/** What the owner's agents see of a loan, without the personal code of its holder. */
function describeLoan({ id, holder, count, lentAt, lastChange }: Loan) {
  return { id, holder, count, since: moment(lentAt), version: lastChange };
}

/** What the holder's agent sees of a loan. */
function describeBorrowed({ photoKey, lentAt, lastChange, ownerId: _, isReturnOnly, ...facts }: BorrowedGear) {
  return { ...facts, hasPhoto: photoKey !== null, since: moment(lentAt), canHandOver: !isReturnOnly, version: lastChange };
}

const moment = (seconds: number) => new Date(seconds * 1000).toISOString();

const describeNote = ({ lastChange, ...note }: LenderNote) => ({ ...note, version: lastChange });
