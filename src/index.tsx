import { Hono, type Context, type MiddlewareHandler } from "hono";
import { bearerAuth } from "hono/bearer-auth";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { csrf } from "hono/csrf";
import { HTTPException } from "hono/http-exception";
import { secureHeaders } from "hono/secure-headers";
import type { CookieOptions } from "hono/utils/cookie";
import { connectAgent, disconnectAgent, findAgent, listAgents } from "./agents";
import {
  cannotTake,
  changeStored,
  confirmStoredSighting,
  deposit,
  endPermission,
  findDepositable,
  findStored,
  listDepositable,
  listPermissions,
  listStored,
  noDay,
  notInStash,
  onlySupplies,
  permitDeposit,
  readDay,
  withdraw,
  wrongPieces,
} from "./deposits";
import type { Env } from "./env";
import { describeFailure } from "./failures";
import { addImport, applyImport, cancelImport, decide, importGone, openImport, readChoices, readListFile, type Choices } from "./imports";
import { finishSignIn, SignInRefused, startSignIn } from "./identity";
import {
  addItem,
  changeState,
  confirmSighting,
  correctOwner,
  countProblem,
  editItem,
  findItem,
  holderProblem,
  isChange,
  isNewId,
  listItems,
  longestText,
  noPieces,
  openPhoto,
  readCondition,
  readItemEntry,
  readPieces,
  readSplitEntry,
  readSupply,
  readText,
  splitItem,
  withoutPhoto,
} from "./inventory";
import { addKit, editKit, findKit, listKits, readKitEntry } from "./kits";
import {
  addBorrowed,
  findBorrowed,
  handOver,
  lend,
  listBorrowed,
  onlyReturn,
  readBorrowedEntry,
  readBorrower,
  readNextHolder,
  returnLoan,
  unresolved,
} from "./loans";
import { serveAgent } from "./mcp";
import { addNote, editNote, findNote, listNotes, readNoteEntry } from "./notes";
import {
  AccessPage,
  AgentKeyPage,
  AgentsPage,
  BorrowedPage,
  DepositablePage,
  DepositPage,
  ImportPage,
  InventoryPage,
  ItemPage,
  KitPage,
  KitsPage,
  LendPage,
  LentPage,
  LoanPage,
  MessagePage,
  NewImportPage,
  NewItemPage,
  NewKitPage,
  NotePage,
  NotesPage,
  PermissionPage,
  SignInRefusedPage,
  SpacesPage,
  StashPage,
  StoredGearPage,
  StoredPage,
  WelcomePage,
  WithoutPhotoPage,
} from "./pages";
import { listRequests, takeRequest } from "./requests";
import { closeSession, findSignedInPerson, openSession, sessionSeconds, type Person } from "./sessions";
import {
  canManage,
  findOwner,
  findSpace,
  grantAccess,
  hasAccess,
  listAdministeredAssociations,
  listMembers,
  listSharedSpaces,
  needsAdministrator,
  nobodyHasCode,
  nothingToSee,
  onlyAdministrators,
  pathOf,
  personalSpace,
  readGrant,
  revokeAccess,
  type OwnedTable,
  type Space,
} from "./spaces";

const cookie = { prefix: "host", path: "/", secure: true, httpOnly: true, sameSite: "Lax" } satisfies CookieOptions;

type App = { Bindings: Env; Variables: { person: Person; space: Space; newId: string; agentId: string } };

const app = new Hono<App>();

app.use(
  csrf(),
  secureHeaders({
    contentSecurityPolicy: {
      defaultSrc: ["'none'"],
      imgSrc: ["'self'"],
      styleSrc: ["'self'"],
      scriptSrc: ["'self'"],
      formAction: ["'self'"],
      frameAncestors: ["'none'"],
      baseUri: ["'none'"],
    },
    // "no-referrer" would also hide the origin that csrf() checks.
    referrerPolicy: "same-origin",
  }),
);

// Phones are shared, so the back button must never bring back the last person's pages.
app.use(async (c, next) => {
  await next();
  c.header("Cache-Control", "no-store");
});

app.get("/", async (c) => {
  const person = await signedInPerson(c);
  if (!person) return c.html(<WelcomePage />);
  const owner = personalSpace(person);
  return c.html(<InventoryPage person={person} owner={owner} items={await listItems(c.env.DB, owner)} />);
});

const requirePerson: MiddlewareHandler<App> = async (c, next) => {
  const person = await signedInPerson(c);
  if (!person) return c.html(<WelcomePage />, 401);
  c.set("person", person);
  await next();
};
app.use("/items/*", requirePerson);
app.use("/lent", requirePerson);
app.use("/borrowed", requirePerson);
app.use("/stored", requirePerson);
app.use("/deposits/*", requirePerson);
app.use("/gear/*", requirePerson);
app.use("/loans/*", requirePerson);
app.use("/kits/*", requirePerson);
app.use("/imports/*", requirePerson);
app.use("/notes/*", requirePerson);
app.use("/spaces/*", requirePerson);
app.use("/agents/*", requirePerson);

/** Opens the space that `find` returns, if the person has access to one. */
function openWith(find: (c: Context<App>) => Promise<Space | null>): MiddlewareHandler<App> {
  return async (c, next) => {
    // A form can take long to arrive, and the person's access may end meanwhile.
    if (c.req.method === "POST") await c.req.parseBody();
    const space = await find(c);
    if (!space) return c.notFound();
    c.set("space", space);
    await next();
  };
}

const openSpace = openWith(findSpaceInPath);
const openInventory = openWith(async (c) => {
  const space = await findSpaceInPath(c);
  return space?.kind === "stash" ? null : space;
});

const openStash = openWith(async (c) => {
  const space = await findSpaceInPath(c);
  return space?.kind === "stash" ? space : null;
});

/** Opens the inventory that the record in the path belongs to. */
const openOwnerOf = (table: OwnedTable) => openWith((c) => findOwner(c.env.DB, c.var.person, table, c.req.param("id")!));

const requireAdministrator: MiddlewareHandler<App> = async (c, next) =>
  c.var.space.role === "administrator" ? next() : refuse(c);
const requireManager: MiddlewareHandler<App> = async (c, next) => (canManage(c.var.space) ? next() : refuse(c));

/** Opens the inventory for which a form that adds a record was opened. Someone else may have signed in since then. */
const openNewOwner: MiddlewareHandler<App> = async (c, next) => {
  const form = await c.req.parseBody();
  const space = typeof form.owner === "string" ? await findSpace(c.env.DB, c.var.person, form.owner) : null;
  if (!space || space.kind === "stash" || !isNewId(form.id)) {
    return c.html(<MessagePage title="Nothing was saved" text="Open the inventory and start again from there." />, 409);
  }
  c.set("space", space);
  c.set("newId", form.id);
  await next();
};

app.on("GET", ["/items/new", "/spaces/:space/items/new"], openInventory, requireManager, (c) =>
  c.html(<NewItemPage person={c.var.person} owner={c.var.space} />),
);

app.post("/items", openNewOwner, requireManager, async (c) => {
  const { person, space, newId } = c.var;
  const form = await c.req.parseBody();
  const entry = await readItemEntry(space, form);
  if ("problem" in entry) return c.html(<NewItemPage person={person} owner={space} typed={form} problem={entry.problem} />, 400);
  await addItem(c.env, space, newId, entry);
  return c.redirect(`/items/${newId}`, 303);
});

app.on("GET", ["/items/without-photo", "/spaces/:space/items/without-photo"], openInventory, async (c) => {
  const { person, space } = c.var;
  return c.html(<WithoutPhotoPage person={person} owner={space} items={withoutPhoto(await listItems(c.env.DB, space))} />);
});

app.get("/items/:id", openOwnerOf("items"), (c) => showItem(c));

app.get("/items/:id/photo", openOwnerOf("items"), async (c) => {
  const id = c.req.param("id");
  return showPhoto(c, `/items/${id}`, () => findItem(c.env.DB, c.var.space, id));
});

app.post("/items/:id", openOwnerOf("items"), requireManager, async (c) => {
  const id = c.req.param("id");
  const form = await c.req.parseBody();
  const entry = await readItemEntry(c.var.space, form);
  if ("problem" in entry) return showItem(c, 400, entry.problem, form);
  const item = await findItem(c.env.DB, c.var.space, id);
  // An older form may have offered the choice, and is refused below.
  const isCurrent = item?.lastChange === form.seen;
  const problem = item && (countProblem(item, entry.count) ?? (isCurrent ? holderProblem(c.var.space, item, entry) : null));
  if (problem) return showItem(c, 400, problem, form);
  if (isChange(form) && (await editItem(c.env, c.var.space, id, entry, form))) return c.redirect(`/items/${id}`, 303);
  // What was typed is not filled in again, because the other fields would undo the newer change.
  return showItem(c, 409, `${changedSince("item")} Also choose a new photo again if you had one.`);
});

app.post("/items/:id/condition", openOwnerOf("items"), async (c) => {
  const id = c.req.param("id");
  const form = await c.req.parseBody();
  const entry = readCondition(form);
  if ("problem" in entry) return showItem(c, 400, entry.problem);
  if (isChange(form) && (await changeState(c.env.DB, c.var.space, id, entry, form))) {
    return c.redirect(`/items/${id}`, 303);
  }
  return showItem(c, 409, changedSince("item"));
});

app.post("/items/:id/owner", openOwnerOf("items"), requireAdministrator, async (c) => {
  const id = c.req.param("id");
  const form = await c.req.parseBody();
  const right = (await listAdministeredAssociations(c.env.DB, c.var.person)).find((association) => association.id === form.owner);
  // The same answer whether or not there is such an owner.
  if (!right) return showItem(c, 400, "Choose an association that you administer.");
  if (isChange(form) && (await correctOwner(c.env.DB, c.var.space, id, right, form))) return c.redirect(`/items/${id}`, 303);
  return showItem(c, 409, changedSince("item"));
});

app.post("/items/:id/split", openOwnerOf("items"), requireManager, async (c) => {
  const { space } = c.var;
  const entry = readSplitEntry(await c.req.parseBody());
  if ("problem" in entry) return c.html(<MessagePage title="Nothing was split" text={entry.problem} />, 400);
  await splitItem(c.env, space, c.req.param("id"), entry);
  if (await findItem(c.env.DB, space, entry.newId)) return c.redirect(`/items/${entry.newId}`, 303);
  const problem =
    "Either the item changed after you opened its page, or no piece would have stayed, or too few are on hand. Open the item again.";
  return c.html(<MessagePage title="Nothing was split" text={problem} />, 409);
});

app.post("/items/:id/sighting", openOwnerOf("items"), async (c) => {
  const id = c.req.param("id");
  const { seen } = await c.req.parseBody();
  if (typeof seen === "string" && (await confirmSighting(c.env.DB, c.var.space, id, seen))) return c.redirect(`/items/${id}`, 303);
  return showItem(c, 409, changedSince("item"));
});

app.get("/items/:id/lend", openOwnerOf("items"), requireManager, (c) => showLendForm(c));

app.post("/items/:id/lend", openOwnerOf("items"), requireManager, async (c) => {
  const id = c.req.param("id");
  const form = await c.req.parseBody();
  const pieces = readPieces(form.pieces);
  if (pieces === null) return showLendForm(c, "Give the number of pieces to lend as a whole number.", form);
  const recipient = await readBorrower(c.env.DB, c.var.space, form);
  if ("problem" in recipient) return showLendForm(c, recipient.problem, form);
  const { id: newId, seen } = form;
  if (isNewId(newId) && typeof seen === "string" && (await lend(c.env.DB, c.var.space, id, { newId, pieces, seen, recipient }))) {
    return c.redirect(`/items/${id}`, 303);
  }
  const problem = "Either the item changed after you opened this form, or fewer pieces are on hand. Open the item again.";
  return c.html(<MessagePage title="Nothing was lent" text={problem} />, 409);
});

app.post("/items/:id/loans/:loan/return", openOwnerOf("items"), requireManager, async (c) => {
  const form = await c.req.parseBody();
  const isReturned = isChange(form) && (await returnLoan(c.env.DB, c.var.space, c.req.param("loan"), form));
  return isReturned ? c.redirect(`/items/${c.req.param("id")}`, 303) : showItem(c, 409, loanChanged);
});

app.on("GET", ["/lent", "/spaces/:space/lent"], openInventory, async (c) => {
  const { person, space } = c.var;
  return c.html(<LentPage person={person} owner={space} items={await listItems(c.env.DB, space)} />);
});

app.on("GET", ["/stored", "/spaces/:space/stored"], openInventory, async (c) => {
  const { person, space } = c.var;
  return c.html(<StoredPage person={person} owner={space} stored={await listStored(c.env.DB, person, space)} />);
});

app.get("/borrowed", (c) => showBorrowed(c));

app.post("/borrowed", openNewOwner, async (c) => {
  const form = await c.req.parseBody();
  const entry = readBorrowedEntry(form);
  if ("problem" in entry) return showBorrowed(c, entry.problem, form);
  await addBorrowed(c.env.DB, c.var.person, c.var.newId, entry);
  return c.redirect("/borrowed", 303);
});

app.get("/loans/:id", (c) => showLoan(c));

app.get("/loans/:id/photo", (c) => {
  const id = c.req.param("id");
  return showPhoto(c, `/loans/${id}`, () => findBorrowed(c.env.DB, c.var.person, id));
});

app.post("/loans/:id/handover", async (c) => {
  const { person } = c.var;
  const id = c.req.param("id");
  const form = await c.req.parseBody();
  const loan = await findBorrowed(c.env.DB, person, id);
  if (loan?.lostSpace) return showLoan(c, 403, onlyReturn(loan.lostSpace));
  const recipient = await readNextHolder(c.env.DB, person, form, loan);
  if ("problem" in recipient) return showLoan(c, 400, recipient.problem, form);
  // Without a loan, the same form may already have ended the person's access to it.
  const isHandedOver = isChange(form) && (await handOver(c.env.DB, person, id, recipient, form));
  return isHandedOver ? c.redirect("/borrowed", 303) : showLoan(c, 409, loanChanged);
});

app.post("/loans/:id/return", async (c) => {
  const form = await c.req.parseBody();
  const isReturned = isChange(form) && (await returnLoan(c.env.DB, c.var.person, c.req.param("id"), form));
  return isReturned ? c.redirect("/borrowed", 303) : showLoan(c, 409, loanChanged);
});

app.on("GET", ["/kits", "/spaces/:space/kits"], openInventory, async (c) => {
  const { person, space } = c.var;
  return c.html(<KitsPage person={person} owner={space} kits={await listKits(c.env.DB, space)} />);
});

app.on("GET", ["/kits/new", "/spaces/:space/kits/new"], openInventory, requireManager, async (c) => {
  const { person, space } = c.var;
  return c.html(<NewKitPage person={person} owner={space} items={await listItems(c.env.DB, space)} />);
});

app.post("/kits", openNewOwner, requireManager, async (c) => {
  const { person, space, newId } = c.var;
  const form = await c.req.parseBody();
  const items = await listItems(c.env.DB, space);
  const entry = readKitEntry(form, items);
  if ("problem" in entry) {
    return c.html(<NewKitPage person={person} owner={space} items={items} typed={form} problem={entry.problem} />, 400);
  }
  await addKit(c.env.DB, space, newId, entry);
  return c.redirect(`/kits/${newId}`, 303);
});

app.get("/kits/:id", openOwnerOf("kits"), async (c) => {
  const { person, space } = c.var;
  const kit = (await findKit(c.env.DB, space, c.req.param("id")))!; // Nothing removes kits.
  return c.html(<KitPage person={person} owner={space} kit={kit} items={await listItems(c.env.DB, space)} />);
});

app.post("/kits/:id", openOwnerOf("kits"), requireManager, async (c) => {
  const { person, space } = c.var;
  const kit = (await findKit(c.env.DB, space, c.req.param("id")))!; // Nothing removes kits.
  const form = await c.req.parseBody();
  const items = await listItems(c.env.DB, space);
  const entry = readKitEntry(form, items);
  if ("problem" in entry) {
    // In an older form the problem can be an item that has left the inventory since.
    if (form.seen === kit.lastChange) {
      return c.html(<KitPage person={person} owner={space} kit={kit} items={items} typed={form} problem={entry.problem} />, 400);
    }
  } else if (isChange(form) && (await editKit(c.env.DB, space, kit.id, entry, form))) {
    return c.redirect(`/kits/${kit.id}`, 303);
  }
  const current = (await findKit(c.env.DB, space, kit.id))!; // Nothing removes kits.
  const problem = changedSince("kit");
  return c.html(<KitPage person={person} owner={space} kit={current} items={await listItems(c.env.DB, space)} problem={problem} />, 409);
});

app.on("GET", ["/imports/new", "/spaces/:space/imports/new"], openInventory, requireManager, (c) =>
  c.html(<NewImportPage person={c.var.person} owner={c.var.space} />),
);

app.post("/imports", openNewOwner, requireManager, async (c) => {
  const { person, space, newId } = c.var;
  const list = await readListFile(space, (await c.req.parseBody()).list);
  if ("problem" in list) return c.html(<NewImportPage person={person} owner={space} problem={list.problem} />, 400);
  await addImport(c.env.DB, person, space, newId, list);
  return c.redirect(`/imports/${newId}`, 303);
});

app.get("/imports/:id", (c) => showImport(c));

app.post("/imports/:id", async (c) => {
  const choices = readChoices(await c.req.parseBody());
  const plan = await openImport(c.env.DB, c.var.person, c.req.param("id"));
  if (!plan) return showImport(c);
  const decided = decide(plan, choices);
  const refusal = "problem" in decided ? decided : await applyImport(c.env.DB, plan, decided.decisions);
  return refusal ? showImport(c, choices, refusal.problem) : c.redirect(pathOf(plan.space) || "/", 303);
});

app.post("/imports/:id/cancel", async (c) => {
  const space = await cancelImport(c.env.DB, c.var.person, c.req.param("id"));
  return space ? c.redirect(pathOf(space) || "/", 303) : c.notFound();
});

app.on("GET", ["/notes", "/spaces/:space/notes"], openInventory, async (c) => {
  const { person, space } = c.var;
  return c.html(<NotesPage person={person} owner={space} notes={await listNotes(c.env.DB, space)} />);
});

app.post("/notes", openNewOwner, requireManager, async (c) => {
  const { person, space, newId } = c.var;
  const form = await c.req.parseBody();
  const entry = readNoteEntry(form);
  if ("problem" in entry) {
    const notes = await listNotes(c.env.DB, space);
    return c.html(<NotesPage person={person} owner={space} notes={notes} typed={form} problem={entry.problem} />, 400);
  }
  await addNote(c.env.DB, space, newId, entry);
  return c.redirect(`${pathOf(space)}/notes`, 303);
});

app.get("/notes/:id", openOwnerOf("lender_notes"), requireManager, async (c) => {
  const { person, space } = c.var;
  const note = (await findNote(c.env.DB, space, c.req.param("id")))!; // Nothing removes notes.
  return c.html(<NotePage person={person} owner={space} note={note} />);
});

app.post("/notes/:id", openOwnerOf("lender_notes"), requireManager, async (c) => {
  const { person, space } = c.var;
  const id = c.req.param("id");
  const form = await c.req.parseBody();
  const entry = readNoteEntry(form);
  const isEntry = !("problem" in entry);
  if (isEntry && isChange(form) && (await editNote(c.env.DB, space, id, entry, form))) {
    return c.redirect(`${pathOf(space)}/notes`, 303);
  }
  const note = (await findNote(c.env.DB, space, id))!; // Nothing removes notes.
  const problem = isEntry ? changedSince("note") : entry.problem;
  return c.html(
    <NotePage person={person} owner={space} note={note} typed={isEntry ? undefined : form} problem={problem} />,
    isEntry ? 409 : 400,
  );
});

app.get("/spaces", async (c) => {
  return c.html(<SpacesPage person={c.var.person} spaces={await listSharedSpaces(c.env.DB, c.var.person)} />);
});

app.get("/spaces/:space", openSpace, async (c) => {
  const { person, space } = c.var;
  if (space.kind === "stash") {
    const { kind, distinction, fill } = c.req.query();
    const wanted = kind ? { kind, distinction, fill } : undefined;
    return c.html(<StashPage person={person} stash={space} stored={await listStored(c.env.DB, person, space)} wanted={wanted} />);
  }
  return c.html(<InventoryPage person={person} owner={space} items={await listItems(c.env.DB, space)} />);
});

app.get("/spaces/:space/deposits/new", openStash, async (c) => {
  const { person, space } = c.var;
  return c.html(<DepositablePage person={person} stash={space} gear={await listDepositable(c.env.DB, person)} />);
});

app.get("/spaces/:space/deposits/new/:gear", openStash, (c) => showDepositForm(c));

app.get("/spaces/:space/deposits/new/:gear/photo", openStash, (c) => {
  const id = c.req.param("gear");
  return showPhoto(c, `${pathOf(c.var.space)}/deposits/new/${id}`, () => findDepositable(c.env.DB, c.var.person, id));
});

app.post("/spaces/:space/deposits/new/:gear", openStash, async (c) => {
  const { person, space } = c.var;
  const form = await c.req.parseBody();
  const gear = await findDepositable(c.env.DB, person, c.req.param("gear"));
  const { id: newId, seen } = form;
  if (gear) {
    const [pieces, day] = [readPieces(form.pieces), readDay(form.day)];
    if (pieces === null) return showDepositForm(c, wrongPieces(gear), form);
    if (!day) return showDepositForm(c, noDay, form);
    if (isNewId(newId) && typeof seen === "string") await deposit(c.env.DB, person, space, gear, { newId, pieces, day, seen });
  }
  // The same form may have been sent before, and then used up the person's right to send it.
  if (isNewId(newId) && (await findStored(c.env.DB, person, newId))) return c.redirect(`/deposits/${newId}`, 303);
  if (!gear) return c.notFound();
  const problem = "Either the gear changed after you opened this form, or not as many pieces can be left. Start again from the stash.";
  return c.html(<MessagePage title="Nothing was recorded" text={problem} />, 409);
});

app.get("/deposits/:id", (c) => showStored(c));

app.get("/deposits/:id/photo", (c) => {
  const id = c.req.param("id");
  return showPhoto(c, `/deposits/${id}`, () => findStored(c.env.DB, c.var.person, id));
});

app.post("/deposits/:id/withdraw", async (c) => {
  const { person } = c.var;
  const id = c.req.param("id");
  const form = await c.req.parseBody();
  const pieces = readPieces(form.pieces);
  if (pieces === null) return showStored(c, 400, noPieces);
  const { id: newId, seen } = form;
  const taken = isNewId(newId) && typeof seen === "string" && (await withdraw(c.env.DB, person, id, { newId, pieces, seen }));
  if (taken) return c.redirect(taken.ownItem ? `/items/${taken.ownItem}` : "/borrowed", 303);
  const gear = await findStored(c.env.DB, person, id);
  if (gear && !gear.canTake) return showStored(c, 403, cannotTake(gear));
  return showStored(c, 409, "Nothing was taken. Either the gear changed after you opened this page, or fewer pieces are there. You see it as it is now.");
});

app.post("/deposits/:id/sighting", async (c) => {
  const id = c.req.param("id");
  const { seen } = await c.req.parseBody();
  const gear = await findStored(c.env.DB, c.var.person, id);
  if (gear && !gear.isInStash) return showStored(c, 403, notInStash);
  const isSeen = gear && typeof seen === "string" && (await confirmStoredSighting(c.env.DB, gear, seen));
  return isSeen ? c.redirect(`/deposits/${id}`, 303) : showStored(c, 409, changedSince("gear"));
});

app.post("/deposits/:id/condition", async (c) => {
  const id = c.req.param("id");
  const form = await c.req.parseBody();
  const entry = readCondition(form);
  if ("problem" in entry) return showStored(c, 400, entry.problem);
  const gear = await findStored(c.env.DB, c.var.person, id);
  if (gear && !gear.isInStash) return showStored(c, 403, notInStash);
  const changed = isChange(form) && (await changeStored(c.env, c.var.person, gear, gear?.count ?? 0, entry, form));
  return changed ? c.redirect(`/deposits/${changed.id}`, 303) : showStored(c, 409, changedSince("gear"));
});

app.post("/deposits/:id/amount", async (c) => {
  const id = c.req.param("id");
  const form = await c.req.parseBody();
  const gear = await findStored(c.env.DB, c.var.person, id);
  if (gear && !gear.isInStash) return showStored(c, 403, notInStash);
  const [pieces, supply] = [readPieces(form.pieces), readSupply(form)];
  if (pieces === null) return showStored(c, 400, noPieces);
  if ("problem" in supply) return showStored(c, 400, supply.problem);
  if (!supply.fill || (gear && !gear.fill)) return showStored(c, 400, onlySupplies);
  const changed = isChange(form) && (await changeStored(c.env, c.var.person, gear, pieces, supply, form));
  if (changed) return c.redirect(`/deposits/${changed.id}`, 303);
  return showStored(c, 409, "Nothing was saved. Either the gear changed after you opened this page, or fewer pieces are there. You see it as it is now.");
});

app.get("/gear/:id/permission", (c) => showPermission(c));

app.post("/gear/:id/permission", async (c) => {
  const { person } = c.var;
  const id = c.req.param("id");
  const form = await c.req.parseBody();
  const gear = await findDepositable(c.env.DB, person, id);
  if (!gear?.canPermit) return c.notFound();
  const [code, pieces] = [readText(form.person), readPieces(form.pieces)];
  if (!code || pieces === null) return showPermission(c, code ? wrongPieces(gear) : nobodyHasCode, form);
  if (!isNewId(form.id)) return showPermission(c, "Open this page again.");
  const refusal = await permitDeposit(c.env.DB, person, gear, { newId: form.id, code, pieces });
  return refusal ? showPermission(c, refusal.problem, form) : c.redirect(`/gear/${id}/permission`, 303);
});

app.post("/gear/:id/permission/:permission/end", async (c) => {
  await endPermission(c.env.DB, c.var.person, c.req.param("permission"));
  return c.redirect(`/gear/${c.req.param("id")}/permission`, 303);
});

app.use("/spaces/:space/access/*", openSpace, requireAdministrator);

app.get("/spaces/:space/access", (c) => showAccess(c));

app.post("/spaces/:space/access", async (c) => {
  const { person, space } = c.var;
  const form = await c.req.parseBody();
  const grant = readGrant(form);
  if ("problem" in grant) return showAccess(c, 400, grant.problem, form);
  if (await grantAccess(c.env.DB, space, grant)) {
    // People who made themselves a contributor cannot open the access page any more.
    return c.redirect(grant.id === person.id ? pathOf(space) : `${pathOf(space)}/access`, 303);
  }
  if (await hasAccess(c.env.DB, space, grant.id)) return showAccess(c, 409, needsAdministrator(space));
  return showAccess(c, 400, nobodyHasCode, form);
});

app.post("/spaces/:space/access/revoke", async (c) => {
  const { person, space } = c.var;
  const id = String((await c.req.parseBody()).person);
  await revokeAccess(c.env.DB, space, id);
  if (await hasAccess(c.env.DB, space, id)) return showAccess(c, 409, needsAdministrator(space));
  return c.redirect(id === person.id ? "/spaces" : `${pathOf(space)}/access`, 303);
});

app.get("/agents", (c) => showAgents(c));

app.post("/agents", openNewOwner, async (c) => {
  const { person, newId } = c.var;
  const form = await c.req.parseBody();
  const name = readText(form.name);
  if (!name) return showAgents(c, 400, `Give the agent a name of up to ${longestText} characters.`);
  const key = await connectAgent(c.env.DB, person, newId, name);
  if (!key) {
    const problem = "This agent is already connected, and its key is shown only once. If you lost it, disconnect the agent and connect it again.";
    return showAgents(c, 409, problem);
  }
  return c.html(<AgentKeyPage person={person} name={name} address={new URL("/mcp", c.req.url).href} agentKey={key} />);
});

app.post("/agents/:id/disconnect", async (c) => {
  await disconnectAgent(c.env.DB, c.var.person, c.req.param("id"));
  return c.redirect("/agents", 303);
});

/** The whole list that an agent asks to import, with what the agent chose. The person can also import it from there. */
app.get("/agents/requests/:id", async (c) => {
  const { person } = c.var;
  const request = (await listRequests(c.env.DB, person)).find(({ id }) => id === c.req.param("id"));
  return request?.kind === "import" ? c.html(<ImportPage person={person} plan={request.plan} choices={request.choices} />) : c.notFound();
});

app.post("/agents/requests/:id/confirm", async (c) => {
  const request = await takeRequest(c.env.DB, c.var.person, c.req.param("id"));
  if (!request) return showAgents(c, 409, noSuchRequest);
  const refusal = await request.carryOut();
  return refusal ? showAgents(c, 409, refusal.problem) : c.redirect("/agents", 303);
});

app.post("/agents/requests/:id/refuse", async (c) => {
  const request = await takeRequest(c.env.DB, c.var.person, c.req.param("id"));
  return request ? c.redirect("/agents", 303) : showAgents(c, 409, noSuchRequest);
});

const requireAgent = bearerAuth<App>({
  verifyToken: async (key, c) => {
    const agent = await findAgent(c.env.DB, key);
    if (!agent) return false;
    c.set("person", agent.person);
    c.set("agentId", agent.agentId);
    return true;
  },
});

app.all("/mcp", requireAgent, (c) => serveAgent(c.req.raw, c.env, c.var.person, c.var.agentId));

app.get("/auth/sign-in", async (c) => {
  const { destination, pending } = await startSignIn(c.env, new URL("/auth/callback", c.req.url));
  setCookie(c, "sign-in", pending, { ...cookie, maxAge: 600 });
  return c.redirect(destination.href, 303);
});

app.get("/auth/callback", async (c) => {
  const identity = await finishSignIn(c.env, new URL(c.req.url), deleteCookie(c, "sign-in", cookie));
  await endSession(c);
  setCookie(c, "session", await openSession(c.env.DB, identity), { ...cookie, maxAge: sessionSeconds });
  return c.redirect("/", 303);
});

app.post("/auth/sign-out", async (c) => {
  await endSession(c);
  return c.redirect("/", 303);
});

app.onError((error, c) => {
  if (error instanceof HTTPException) return error.getResponse();
  if (error instanceof SignInRefused) {
    console.warn(`Sign-in refused: ${error.reason}`);
    return c.html(<SignInRefusedPage />, 403);
  }
  console.error(describeFailure(error));
  return c.html(<MessagePage title="Something went wrong" text="Go back and try again." />, 500);
});

app.notFound((c) => c.html(<MessagePage title="Not found" text={nothingToSee} />, 404));

const changedSince = (record: "item" | "kit" | "note" | "gear") =>
  `Nothing was saved, because the ${record} changed after you opened this page. You see it as it is now. Make your change again.`;

const loanChanged = `Nothing was saved, because the loan changed after you opened this page. You see it as it is now. ${unresolved}`;

/** The space that the path names, which is the person's own unless it names another one. */
async function findSpaceInPath(c: Context<App>) {
  const id = c.req.param("space");
  return id ? findSpace(c.env.DB, c.var.person, id) : personalSpace(c.var.person);
}

/** Shows the item in the path as it is now. */
async function showItem(c: Context<App>, status: 200 | 400 | 409 = 200, problem?: string, typed?: Record<string, unknown>) {
  const { person, space } = c.var;
  const item = await findItem(c.env.DB, space, c.req.param("id")!);
  if (!item) return c.notFound();
  const administered = space.role === "administrator" ? await listAdministeredAssociations(c.env.DB, person) : [];
  const others = administered.filter(({ id }) => id !== space.id);
  return c.html(
    <ItemPage person={person} owner={space} otherOwners={others} item={item} typed={typed} problem={problem} />,
    status,
  );
}

async function showLendForm(c: Context<App>, problem?: string, typed?: Record<string, unknown>) {
  const { person, space } = c.var;
  const item = await findItem(c.env.DB, space, c.req.param("id")!);
  if (!item) return c.notFound();
  return c.html(<LendPage person={person} owner={space} item={item} typed={typed} problem={problem} />, problem ? 400 : 200);
}

async function showDepositForm(c: Context<App>, problem?: string, typed?: Record<string, unknown>) {
  const { person, space } = c.var;
  const gear = await findDepositable(c.env.DB, person, c.req.param("gear")!);
  if (!gear) return c.notFound();
  return c.html(<DepositPage person={person} stash={space} gear={gear} typed={typed} problem={problem} />, problem ? 400 : 200);
}

/** Shows the gear of the deposit in the path as it is now. */
async function showStored(c: Context<App>, status: 200 | 400 | 403 | 409 = 200, problem?: string) {
  const { person } = c.var;
  const gear = await findStored(c.env.DB, person, c.req.param("id")!);
  return gear ? c.html(<StoredGearPage person={person} gear={gear} problem={problem} />, status) : c.notFound();
}

async function showPermission(c: Context<App>, problem?: string, typed?: Record<string, unknown>) {
  const { person } = c.var;
  const gear = await findDepositable(c.env.DB, person, c.req.param("id")!);
  if (!gear?.canPermit) return c.notFound();
  const permissions = await listPermissions(c.env.DB, person, gear);
  return c.html(
    <PermissionPage person={person} gear={gear} permissions={permissions} typed={typed} problem={problem} />,
    problem ? 400 : 200,
  );
}

async function showBorrowed(c: Context<App>, problem?: string, typed?: Record<string, unknown>) {
  const { person } = c.var;
  const borrowed = await listBorrowed(c.env.DB, person);
  return c.html(<BorrowedPage person={person} borrowed={borrowed} typed={typed} problem={problem} />, problem ? 400 : 200);
}

/** Shows the holder the loan in the path as it is now. */
async function showLoan(c: Context<App>, status: 200 | 400 | 403 | 409 = 200, problem?: string, typed?: Record<string, unknown>) {
  const loan = await findBorrowed(c.env.DB, c.var.person, c.req.param("id")!);
  if (!loan) return c.notFound();
  return c.html(<LoanPage person={c.var.person} loan={loan} typed={typed} problem={problem} />, status);
}

/** Shows what the import in the path would do now, with the choices made so far. */
async function showImport(c: Context<App>, choices?: Choices, problem?: string) {
  const { person } = c.var;
  const plan = await openImport(c.env.DB, person, c.req.param("id")!);
  if (!plan) return c.html(<MessagePage title="Nothing to import" text={importGone} />, 404);
  return c.html(<ImportPage person={person} plan={plan} choices={choices} problem={problem} />, problem ? 409 : 200);
}

/** Answers with the photo of what `find` finds, which `page` shows. */
async function showPhoto(c: Context<App>, page: string, find: Parameters<typeof openPhoto>[1]) {
  // A tab with only the image could not stop showing it when someone else signs in. The page does.
  if (c.req.header("Sec-Fetch-Dest") === "document") return c.redirect(page, 303);
  const photo = await openPhoto(c.env, find);
  if (!photo) return c.notFound();
  return c.body(photo.body, 200, { "Content-Type": "image/jpeg" });
}

const noSuchRequest = "This request is no longer open. Either it was answered or the records have changed since. Look at them as they are now.";

async function showAgents(c: Context<App>, status: 200 | 400 | 409 = 200, problem?: string) {
  const { person } = c.var;
  const [agents, requests] = await Promise.all([listAgents(c.env.DB, person), listRequests(c.env.DB, person)]);
  return c.html(<AgentsPage person={person} agents={agents} requests={requests} problem={problem} />, status);
}

async function showAccess(c: Context<App>, status: 200 | 400 | 409 = 200, problem?: string, typed?: Record<string, unknown>) {
  const { person, space } = c.var;
  const members = await listMembers(c.env.DB, space);
  return c.html(<AccessPage person={person} space={space} members={members} typed={typed} problem={problem} />, status);
}

function refuse(c: Context<App>) {
  return c.html(<MessagePage title="Not allowed" text={onlyAdministrators} />, 403);
}

async function endSession(c: Context<App>) {
  const token = deleteCookie(c, "session", cookie);
  if (token) await closeSession(c.env.DB, token);
}

async function signedInPerson(c: Context<App>) {
  const token = getCookie(c, "session", "host");
  return token ? findSignedInPerson(c.env.DB, token) : null;
}

export default app;
