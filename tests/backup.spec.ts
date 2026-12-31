import type { APIRequestContext, PlaywrightWorkerArgs } from "@playwright/test";
import { createPrivateKey, createPublicKey } from "node:crypto";
import { cpSync, existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Readable } from "node:stream";
import { createKeys, open, seal } from "../scripts/sealed-file.ts";
import { agentKey, clientOf, idOf, openClient, openRequests, readPhoto, recordCalls, refusal, use } from "./support/agent.ts";
import { alter, initialize, makeKeys, runScript, startApp, startScript, storedPhotos, temporaryState, type App } from "./support/app.ts";
import { people, type Person, type Provider } from "./support/provider.ts";
import {
  addItemDirectly,
  addKitDirectly,
  addNoteDirectly,
  addSpace,
  bluePhoto,
  depositDirectly,
  expect,
  expectColour,
  fact,
  giveAccess,
  importDirectly,
  itemEntry,
  lendDirectly,
  openForm,
  permitDirectly,
  permitTaking,
  personalCode,
  recordsOf,
  redPhoto,
  signIn,
  signInDirectly,
  stockStash,
  test as base,
  withdrawDirectly,
} from "./support/test.ts";

type People = Record<Lowercase<Person>, APIRequestContext>;
type Example = Awaited<ReturnType<typeof fillSource>>;

const adasList = `name,count,weight_grams,condition,location
Example lamp,1,100,good,Example shelf
Example stove,1,450,good,Example shelf
Example carabiner,6,50,good,Example shelf
`;

/** The sling is one item of six pieces. Nobody knows the weight of the sack. */
const clubList = `name,count,weight_grams,distinction,condition,location
Example rope,1,3600,60 m,good,Example shed
Example sling,6,60,120 cm,good,Example shed
Example drill,1,3000,,good,Example shed
Example sack,1,,,good,Example shed
`;

/** More rows than the restore adds at once. */
const bosList = ["name", ...Array.from({ length: 101 }, (_, index) => `Example peg ${index + 1}`)].join("\n");

/** The path of the item with this name in the inventory. */
async function itemIn(person: APIRequestContext, inventory: string, name: string) {
  const page = await (await person.get(inventory)).text();
  return [...page.matchAll(/<a href="(\/items\/[\da-f-]{36})">(.*?)<\/a>/gs)].find(([, , text]) => text.includes(name))![1];
}

/**
 * Example Club and Example Stash, which Dia administers and to which Cy contributes. Bo lost access to both and still has the
 * club's rope and the tarp that Ada had left in the stash. Ada never had access to either.
 */
async function fillSource(app: App, everyone: People) {
  const { ada, bo, cy, dia } = everyone;
  await importDirectly(ada, "", adasList);
  await importDirectly(bo, "", bosList);
  const [lamp, stove, carabiners] = [
    await itemIn(ada, "/", "Example lamp"),
    await itemIn(ada, "/", "Example stove"),
    await itemIn(ada, "/", "Example carabiner"),
  ];
  const entry = itemEntry({ weight: "100", condition: "good", holder: "owner", location: "Example shelf" });
  const photographed = await ada.post(lamp, { multipart: { ...(await openForm(ada, lamp)), ...entry, photo: bluePhoto } });
  expect(photographed.status()).toBe(200);
  const kits = [await addKitDirectly(ada, "Example day kit", [stove, lamp]), await addKitDirectly(ada, "Example camp kit", [stove])];
  await addNoteDirectly(ada, "Example tent of Ada's friend");
  await lendDirectly(ada, carabiners, { person: await personalCode(bo) }, "2");
  const saw = { ...(await openForm(ada, "/borrowed")), name: "Example saw", count: "1", lender: "Gil" };
  expect((await ada.post("/borrowed", { form: saw })).status()).toBe(200);

  const stocked = await stockStash(app, everyone);
  const { stash } = stocked;
  await permitTaking(app, stocked.older, cy);
  await giveAccess(dia, stash, bo);
  await permitDirectly(ada, await addItemDirectly(ada, { name: "Example tarp", condition: "good" }, redPhoto), dia);
  const tarp = await withdrawDirectly(bo, await depositDirectly(dia, stash, "Example tarp"));
  await permitDirectly(ada, stove, dia); // Dia has not used this one yet.
  const chocks = await addItemDirectly(ada, { name: "Example chock", count: "5", weight: "30", condition: "good", location: "Example shelf" });
  await permitDirectly(ada, chocks, dia);
  await withdrawDirectly(ada, await depositDirectly(dia, stash, "Example chock", "2"));

  const club = await addSpace(app, "association", "Example Club", dia);
  await giveAccess(dia, club, bo);
  await giveAccess(dia, club, cy);
  await importDirectly(dia, club, clubList);
  const [rope, sling, drill, sack] = [
    await itemIn(dia, club, "Example rope"),
    await itemIn(dia, club, "Example sling"),
    await itemIn(dia, club, "Example drill"),
    await itemIn(dia, club, "Example sack"),
  ];
  const enriched = itemEntry({ name: "Example drill", weight: "2900", distinction: "with two batteries", condition: "worn", location: "Example van" });
  expect((await dia.post(drill, { multipart: { ...(await openForm(dia, drill)), ...enriched, photo: redPhoto } })).status()).toBe(200);
  const clubKit = await addKitDirectly(dia, "Example club kit", [rope, drill], club);
  const clubNote = await addNoteDirectly(dia, "Example winch of a neighbour", club);
  const slings = await depositDirectly(dia, stash, "Example sling", "2");
  await lendDirectly(dia, sling, { name: "Fay" }, "2");
  expect((await cy.post(`${slings}/sighting`, { form: await openForm(cy, slings) })).status()).toBe(200);
  await lendDirectly(dia, sack, { person: await personalCode(dia) });
  const ropeLoan = await lendDirectly(dia, rope, { person: await personalCode(bo) });
  expect(await importDirectly(dia, club, clubList)).toMatch(/New \(0\).*Matching \(4\).*Uncertain \(0\)/s);

  for (const space of [club, stash]) {
    const revoked = await dia.post(`${space}/access/revoke`, { form: { person: await personalCode(bo) } });
    expect(revoked.status()).toBe(200);
  }
  return { ...stocked, lamp, stove, carabiners, chocks, kits, tarp, club, rope, sling, drill, sack, slings, ropeLoan, clubKit, clubNote };
}

/** Everything that the person can reach from their inventory, page by page, with the photos on it. */
async function pagesOf(person: APIRequestContext) {
  const pages: Record<string, string> = {};
  let found = ["/"];
  while (found.length > 0) {
    const opened = await recordsOf(person, found);
    Object.assign(pages, opened);
    const links = Object.values(opened).flatMap((page) => [...page.matchAll(/href="(\/[^"]*)"/g)]);
    const paths = new Set(links.map(([, path]) => path.replaceAll("&amp;", "&")));
    // Agents do not come back, and the others show no other records.
    found = [...paths].filter((path) => !(path in pages) && !/^\/(agents|auth|style)|\/lend$/.test(path));
  }
  const photos: Record<string, string> = {};
  for (const [, path] of Object.values(pages).join().matchAll(/src="(\/[^"]*\/photo)"/g)) {
    photos[path] ??= (await (await person.get(path)).body()).toString("base64");
  }
  return { pages, photos };
}

/** Everything that the person's agent can list. */
async function listsOf(app: App, person: APIRequestContext) {
  const agent = await clientOf(app, person);
  const spaces: { id: string; kind: string }[] = await use(agent, "list_spaces");
  const lists: Record<string, unknown> = { spaces, borrowed: await use(agent, "list_borrowed"), depositable: await use(agent, "list_depositable") };
  for (const { id, kind } of spaces) {
    const tools = kind === "stash" ? ["list_stored"] : ["list_items", "list_lent", "list_kits", "list_notes", "list_stored"];
    for (const tool of tools) lists[`${tool} ${id}`] = await use(agent, tool, { space: id });
    if (kind === "stash") lists[`totals ${id}`] = await use(agent, "list_supply_totals", { stash: id });
  }
  return lists;
}

const viewsOf = async (app: App, person: APIRequestContext) => ({ ...(await pagesOf(person)), lists: await listsOf(app, person) });

interface Recovery {
  /** The restored copy. The app that was backed up has stopped. */
  app: App;
  example: Example;
  /** What everyone saw before the backup. */
  views: Record<Lowercase<Person>, Awaited<ReturnType<typeof viewsOf>>>;
  /** What let Ada and her agent into the app that was backed up. */
  credentials: { session: string; key: string };
  /** The directories of the app that was backed up and of an app without any records. */
  source: string;
  empty: string;
  /** Holds the keys and the backup. */
  files: Record<"directory" | "saveKey" | "unlockKey" | "backup", string>;
}

/** Runs an app with the example until `save` has made a backup of it, and returns what people saw and used there. */
async function useSource(state: string, provider: Provider, playwright: PlaywrightWorkerArgs["playwright"], save: () => void) {
  await using app = await startApp(state, provider);
  const signedIn = people.map(async (person) => {
    const requests = await playwright.request.newContext({ baseURL: app.url, extraHTTPHeaders: { origin: app.url } });
    await signInDirectly(requests, person);
    return [person.toLowerCase(), requests] as const;
  });
  const everyone = Object.fromEntries(await Promise.all(signedIn)) as People; // Everyone is among `people`.
  const example = await fillSource(app, everyone);
  const [ada, bo, cy, dia] = await Promise.all([everyone.ada, everyone.bo, everyone.cy, everyone.dia].map((person) => viewsOf(app, person)));
  const credentials = { session: (await everyone.ada.storageState()).cookies[0].value, key: await agentKey(everyone.ada) };
  save();
  for (const requests of Object.values(everyone)) await requests.dispose();
  return { example, views: { ada, bo, cy, dia }, credentials };
}

/** Everyone in these tests is in the backup, and signs in again to the copy restored from it. */
const test = base.extend<object, { recovery: Recovery }>({
  newPeople: async ({}, use) => use(),
  recovery: [
    async ({ provider, playwright }, use) => {
      using directory = temporaryState();
      const [saveKey, unlockKey, backup] = ["save.key", "unlock.key", "zaino.backup"].map((name) => join(directory.path, name));
      const made = makeKeys(saveKey, unlockKey);
      expect(made.status, made.output).toBe(0);
      using empty = temporaryState();
      initialize(empty.path);
      using source = copyOf(empty.path);
      const before = await useSource(source.path, provider, playwright, () => {
        const saved = runScript("backup:save", source.path, saveKey, backup);
        expect(saved.status, saved.output).toBe(0);
      });
      const files = { directory: directory.path, saveKey, unlockKey, backup };
      using copy = copyOf(empty.path);
      const restored = runScript("backup:restore", copy.path, unlockKey, backup);
      expect(restored.status, restored.output).toBe(0);
      await using app = await startApp(copy.path, provider);
      await use({ app, ...before, source: source.path, empty: empty.path, files });
    },
    { scope: "worker", timeout: 120_000 },
  ],
  app: [async ({ recovery }, use) => use(recovery.app), { scope: "worker" }],
});

/** A copy of an app's database and photos, removed when it goes out of scope. Faster than creating another database. */
function copyOf(state: string) {
  const copy = temporaryState();
  cpSync(state, copy.path, { recursive: true });
  return copy;
}

/** What no message to the operator may contain. */
const privateContent = /Ada|Dia|Fay|Gil|Example|D1_ERROR/;

// This one comes first, because the others change records of the restored copy.
test("everyone sees the same records, photos and access in the restored copy, on their pages and through their agents", async ({
  app,
  recovery,
  ada,
  bo,
  cy,
  dia,
}) => {
  const { example, views } = recovery;
  expect(await viewsOf(app, ada)).toEqual(views.ada);
  expect(await viewsOf(app, bo)).toEqual(views.bo);
  expect(await viewsOf(app, cy)).toEqual(views.cy);
  expect(await viewsOf(app, dia)).toEqual(views.dia);

  // The comparison covers what the example is there for.
  const { stash, club, lamp, kits, rope, sling, drill, older, slings, tarp, ropeLoan } = example;
  expect(Object.keys(views.ada.pages)).toEqual(expect.arrayContaining(["/", "/notes", "/lent", "/stored", "/borrowed", lamp, ...kits, older]));
  expect(Object.keys(views.bo.pages)).toEqual(expect.arrayContaining([tarp, ropeLoan]));
  expect(Object.keys(views.cy.pages)).toEqual(expect.arrayContaining([club, stash, `${club}/notes`, rope, sling, drill, slings]));
  expect(Object.keys(views.dia.pages)).toEqual(expect.arrayContaining([`${club}/access`, `${stash}/access`, `${club}/lent`]));
  expect(views.ada.photos[`${lamp}/photo`]).toBe(bluePhoto.buffer.toString("base64"));
  expect(views.bo.photos[`${tarp}/photo`]).toBe(redPhoto.buffer.toString("base64"));
  expect(JSON.stringify(views.dia.lists.depositable)).toContain("Example stove");
  // The pegs and the canister that he left in the stash.
  expect(views.bo.pages["/"].match(/<li>/g)).toHaveLength(103);
});

test("Ada reopens her inventory on a phone and through an agent, and goes on using it", async ({ page, app, recovery, ada }) => {
  const { lamp, stove, kits, carabiners, chocks } = recovery.example;
  await signIn(page, "Ada");
  await expect(page.getByText("1000 g known, 4 weights missing")).toBeVisible();
  await expect(page.getByRole("listitem")).toHaveCount(6);
  await page.goto(chocks);
  await expect(fact(page, "Last recorded holder")).toHaveText("Ada: 1, Unknown: 4");
  await expect(fact(page, "Count")).toHaveText("5, 4 on hand (1 with Ada, 3 unknown) and 1 stored");
  await page.goto(lamp);
  await expectColour(page.getByRole("img", { name: "Photo of Example lamp" }), "blue");
  await page.goto(carabiners);
  await expect(fact(page, "Count")).toHaveText("6, 4 on hand and 2 lent");
  for (const kit of kits) {
    await page.goto(kit);
    await expect(page.getByRole("checkbox", { name: "Example stove" })).toBeChecked();
  }
  await page.goto("/notes");
  await expect(page.getByText("Example tent of Ada's friend")).toBeVisible();

  await page.goto(stove);
  await page.getByLabel("Weight in grams").fill("500");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(fact(page, "Weight")).toHaveText("500 g");
  const agent = await clientOf(app, ada);
  expect(await use(agent, "read_item", { item: idOf(chocks) })).toMatchObject({ heldCount: 1, onHand: 4, stored: [{ count: 1 }], usable: 2 });
  const read = await use(agent, "read_item", { item: idOf(stove) });
  expect(read).toMatchObject({ owner: "Ada", weightGrams: 500 });
  await use(agent, "change_condition", { item: idOf(stove), version: read.version, condition: "worn" });
  await page.reload();
  await expect(fact(page, "Condition")).toHaveText("Worn");
  expect(await readPhoto(agent, idOf(lamp))).toEqual(bluePhoto.buffer);
});

test("Cy checks club and stash gear on a phone and through an agent, and manages neither", async ({ page, app, recovery, ada, cy, dia }) => {
  const { club, stash, drill, older, sling, slings, clubKit, clubNote } = recovery.example;
  await signIn(page, "Cy");
  await page.goto(drill);
  await page.getByLabel("Condition").selectOption("Broken");
  await page.getByRole("button", { name: "Save condition" }).click();
  await expect(fact(page, "Condition")).toHaveText("Broken");
  await page.goto(stash);
  await expect(fact(page, "Example canister")).toHaveText("3 full and 1 partly used, about 790 g (estimate)");
  await page.goto(slings);
  await expect(page.getByText("5 March 2026").first()).toBeVisible();
  // Someone at the other computer had let Cy take these supplies of Ada's.
  await page.goto(older);
  await expect(page.getByRole("button", { name: "I have taken it" })).toBeVisible();
  await expect(fact(page, "Last checked")).toHaveText("No sighting confirmed");
  await page.getByRole("button", { name: "I have just seen it" }).click();
  await expect(fact(page, "Last checked")).toHaveText(/^\d+ \w+ 20\d\d$/);

  const agent = await clientOf(app, cy);
  const item = await use(agent, "read_item", { item: idOf(sling) });
  expect((await use(agent, "confirm_sighting", { item: idOf(sling), version: item.version })).lastChecked).not.toBeNull();
  const stored = await use(agent, "read_stored", { deposit: idOf(slings) });
  await use(agent, "confirm_stored_sighting", { deposit: idOf(slings), version: stored.version });

  const records = [club, drill, sling, clubKit, `${club}/notes`, `${club}/access`, stash, `${stash}/access`];
  const before = await recordsOf(dia, records);
  const adas = await personalCode(ada);
  for (const space of [club, stash]) {
    expect((await cy.get(`${space}/access`)).status()).toBe(403);
    expect((await cy.post(`${space}/access`, { form: { person: adas, role: "contributor" } })).status()).toBe(403);
    expect((await cy.post(`${space}/access/revoke`, { form: { person: await personalCode(dia) } })).status()).toBe(403);
    expect(await refusal(agent, "grant_access", { space: idOf(space), person: adas, role: "contributor" })).toContain("Only an administrator");
  }
  expect((await cy.get(`${club}/imports/new`)).status()).toBe(403);
  expect((await cy.post(`${drill}/owner`, { form: { ...(await openForm(cy, drill)), owner: idOf(club) } })).status()).toBe(403);
  const { version } = await use(agent, "read_item", { item: idOf(drill) });
  expect(await refusal(agent, "correct_owner", { item: idOf(drill), version, owner: idOf(club) })).toContain("Only an administrator");
  expect(await refusal(agent, "preview_import", { space: idOf(club), csv: clubList })).toContain("Only an administrator");
  expect(await refusal(agent, "update_note", { note: idOf(clubNote), version: "", lender: "Taken", gear: "Taken" })).toContain("Only an administrator");
  expect(await openRequests(cy)).toEqual([]);
  expect(await recordsOf(dia, records)).toEqual(before);
});

test("Dia still manages club gear and access on a phone, and confirms there what her agent asks for", async ({ page, app, recovery, ada, dia }) => {
  const { club, sling, sack } = recovery.example;
  const other = await addSpace(app, "association", "Example Ski Club", dia);
  await signIn(page, "Dia");
  await page.goto(`${club}/lent`);
  for (const holder of ["Fay", "Dia", "Bo"]) await expect(page.getByRole("heading", { name: holder, exact: true })).toBeVisible();
  await page.goto("/borrowed");
  await expect(page.getByRole("listitem")).toHaveText([/Example sack.*Owner: Example Club/]);

  await page.goto(`${club}/access`);
  await page.getByLabel("Personal code").fill(await personalCode(ada));
  await page.getByLabel("Role").selectOption("Contributor");
  await page.getByRole("button", { name: "Give access" }).click();
  await expect(page.getByRole("listitem")).toHaveText([/^Ada/, /^Cy/, /^Dia/]);
  expect((await ada.get(sling)).status()).toBe(200);

  const agent = await clientOf(app, dia);
  await use(agent, "revoke_access", { space: idOf(club), person: await personalCode(ada) });
  const { version } = await use(agent, "read_item", { item: idOf(sack) });
  await use(agent, "correct_owner", { item: idOf(sack), version, owner: idOf(other) });
  expect((await ada.get(sling)).status()).toBe(200);
  await page.goto("/agents");
  for (const left of [1, 0]) {
    await page.getByRole("button", { name: "Confirm" }).first().click();
    await expect(page.getByRole("button", { name: "Confirm" })).toHaveCount(left);
  }
  expect((await ada.get(sling)).status()).toBe(404);
  await page.goto(sack);
  await expect(fact(page, "Owner")).toHaveText("Example Ski Club");
  await page.getByLabel("Right owner").selectOption("Example Club");
  await page.getByRole("button", { name: "Correct the owner" }).click();
  await expect(fact(page, "Owner")).toHaveText("Example Club");
});

test("outsiders, revoked members and signed-out callers get nothing, and Bo can only return what he still has", async ({
  page,
  app,
  recovery,
  ada,
  bo,
  dia,
  request,
}) => {
  const { club, stash, rope, drill, sling, slings, older, lamp, kits, clubKit, clubNote, tarp, ropeLoan } = recovery.example;
  const shared = [club, `${club}/lent`, `${club}/kits`, `${club}/notes`, `${club}/access`, stash, `${stash}/access`, rope, drill, `${drill}/photo`, sling, slings, clubKit, clubNote];
  const adas = [lamp, `${lamp}/photo`, ...kits, `/gear/${idOf(lamp)}/permission`];
  const seen = async () => [await recordsOf(dia, [club, rope, drill, sling, slings, clubKit, `${club}/access`]), await recordsOf(ada, ["/", "/notes", lamp, ...kits])];
  const before = await seen();
  const taken = { ...(await openForm(dia, drill)), ...itemEntry({ name: "Taken" }), person: await personalCode(bo), role: "administrator", lender: "Taken", gear: "Taken", pieces: "1" };
  const signedOut = { headers: { origin: app.url, cookie: "__Host-session=guess" } };
  const everything = [...shared, ...adas];
  for (const [person, paths, options, status] of [[ada, shared, {}, 404], [bo, [...everything, older], {}, 404], [request, [...everything, older, tarp, ropeLoan], signedOut, 401]] as const) {
    for (const answer of await Promise.all(paths.map((path) => person.get(path, options)))) {
      expect(answer.status(), answer.url()).toBe(status);
      expect(await answer.text()).not.toMatch(/Example|Fay|Cy/);
    }
    const changes = [drill, `${drill}/condition`, `${drill}/sighting`, `${drill}/lend`, `${club}/access`, `${club}/access/revoke`, `${stash}/access`, `${slings}/withdraw`, `${slings}/condition`, clubKit, clubNote];
    for (const path of changes) expect((await person.post(path, { ...options, form: taken })).status(), path).toBe(status);
  }
  const bos = await clientOf(app, bo);
  for (const [agent, space, item, kit, note] of [
    [await clientOf(app, ada), club, drill, clubKit, clubNote],
    [bos, club, drill, clubKit, clubNote],
  ] as const) {
    for (const [tool, input] of recordCalls({ space: idOf(space), item: idOf(item), kit: idOf(kit), note: idOf(note) })) {
      expect(await refusal(agent, tool, input), tool).toBe("There is nothing here that you can see.");
    }
    expect(await refusal(agent, "list_stored", { space: idOf(stash) })).toBe("There is nothing here that you can see.");
  }
  expect(await refusal(bos, "list_notes", { space: await personalCode(ada) })).toBe("There is nothing here that you can see.");
  expect(await refusal(bos, "read_photo", { item: idOf(lamp) })).toBe("There is nothing here that you can see.");
  expect(await seen()).toEqual(before);

  await signIn(page, "Bo");
  await page.goto(ropeLoan);
  await expect(page.getByRole("button", { name: "Hand over" })).toHaveCount(0);
  await page.getByRole("button", { name: "Record its return" }).click();
  await expect(page.getByRole("listitem")).toHaveCount(2); // Ada's carabiners and tarp
  const { version } = (await use(bos, "list_borrowed")).find(({ id }: { id: string }) => id === idOf(tarp));
  expect(await readPhoto(bos, idOf(tarp), "read_borrowed_photo")).toEqual(redPhoto.buffer);
  await use(bos, "return_loan", { loan: idOf(tarp), version });
  for (const path of [ropeLoan, tarp, `${tarp}/photo`, rope, stash]) expect((await bo.get(path)).status(), path).toBe(404);
  expect(await refusal(bos, "read_borrowed_photo", { loan: idOf(tarp) })).toBe("There is nothing here that you can see.");
  expect(app.log()).not.toMatch(privateContent);
});

test("importing the club's list again after the restore adds nothing and keeps its details, loans and deposits", async ({ recovery, dia }) => {
  const { club, stash, drill, sling, slings } = recovery.example;
  const paths = [club, `${club}/lent`, `${club}/kits`, drill, sling, slings, stash];
  const before = await recordsOf(dia, paths);

  expect(await importDirectly(dia, club, clubList)).toMatch(/New \(0\).*Matching \(4\).*Uncertain \(0\)/s);

  expect(await recordsOf(dia, paths)).toEqual(before);
  expect(before[drill]).toMatch(/Example van.*with two batteries.*2900 g/s);
  expect(before[drill]).toContain('<img class="photo"');
  expect(before[sling]).toContain("<dt>Last recorded holder</dt><dd>Unknown: 4, Fay: 2</dd>");
  expect(before[sling]).toContain("<dt>Count</dt><dd>6, 2 on hand, 2 lent and 2 stored</dd>");
  expect(before[`${club}/lent`]).toMatch(/Fay.*Example sling.*2 pieces/s);
  expect(before[slings]).toMatch(/Left by<\/dt><dd>.*5 March 2026/s);
});

test("no role in the app opens a backup, and neither what let people in before nor the keys of backups do so now", async ({ app, recovery, dia, request }) => {
  const { credentials, files } = recovery;
  const agent = await clientOf(app, dia);
  const { tools } = await agent.listTools();
  expect(tools.filter(({ name, description }) => /back.?up|restore|export/i.test(`${name} ${description}`))).toEqual([]);
  for (const path of ["/backup", "/backups", "/backup/save", "/backup/restore", "/restore", "/export", "/zaino.backup"]) {
    expect((await dia.get(path)).status(), path).toBe(404);
    expect((await dia.post(path)).status(), path).toBe(404);
  }

  expect((await request.get("/kits", { headers: { cookie: `__Host-session=${credentials.session}` } })).status()).toBe(401);
  const keys = [files.saveKey, files.unlockKey].map((path) => readFileSync(path, "utf8").split("\n")[1]);
  for (const key of [credentials.key, ...keys]) {
    await expect(openClient(app, key)).rejects.toThrow();
    expect((await request.get("/kits", { headers: { cookie: `__Host-session=${key}`, authorization: `Bearer ${key}` } })).status()).toBe(401);
  }
  expect(await (await dia.get("/agents")).text()).not.toContain(credentials.key);
});

test("a damaged backup or the wrong key leaves an empty copy empty, and nothing is restored over records", async ({ app, recovery, ada, dia }) => {
  const { files, source, empty, example } = recovery;
  const original = readFileSync(files.backup);
  const middle = original.length >> 1;
  const changed = Buffer.from(original);
  changed[middle] ^= 1;
  // The last photo is stored with 20 bytes around it, and 20 more mark the end.
  const lastPhoto = original.length - 20 - (redPhoto.buffer.length + 20);
  const damages = {
    "a changed byte": changed,
    "no last photo": Buffer.concat([original.subarray(0, lastPhoto), original.subarray(-20)]),
    "a missing end": original.subarray(0, -20),
    "part of a photo missing": Buffer.concat([original.subarray(0, -300), original.subarray(-200)]),
    "something added": Buffer.concat([original, original.subarray(-20)]),
    "only its beginning": original.subarray(0, 30),
    "nothing in it": Buffer.alloc(0),
  };
  using copy = copyOf(empty);
  // None of these restores may write anything, so they do not have to wait for each other.
  const attempts = Object.entries(damages).map(async ([damage, bytes]) => {
    const damaged = join(files.directory, `${damage}.backup`);
    writeFileSync(damaged, bytes);
    return [damage, await startScript("backup:restore", copy.path, files.unlockKey, damaged)] as const;
  });
  for (const [damage, refused] of await Promise.all(attempts)) {
    expect(refused.status, damage).toBe(1);
    expect(refused.output, damage).toContain("Nothing was restored. The backup is damaged");
    expect(refused.output, damage).not.toMatch(privateContent);
  }

  const otherUnlockKey = join(files.directory, "other-unlock.key");
  expect(makeKeys(join(files.directory, "other-save.key"), otherUnlockKey).status).toBe(0);
  for (const [key, reason] of [[files.saveKey, "is not an unlock key"], [otherUnlockKey, "this is not the key that unlocks it"]]) {
    const refused = runScript("backup:restore", copy.path, key, files.backup);
    expect(refused.status).toBe(1);
    expect(refused.output).toContain(reason);
  }

  // Only a copy without records takes a backup, and each restore stores its own photos. So the refused ones left nothing.
  const restored = runScript("backup:restore", copy.path, files.unlockKey, files.backup);
  expect(restored.status, restored.output).toBe(0);
  expect(restored.output).not.toMatch(privateContent);
  expect(storedPhotos({ state: copy.path })).toBe(storedPhotos({ state: source }));

  const seen = async () => [await recordsOf(ada, ["/", example.lamp, "/kits", "/lent"]), await recordsOf(dia, [example.club, example.stash])];
  const before = await seen();
  const refused = runScript("backup:restore", app.state, files.unlockKey, files.backup);
  expect(refused.status).toBe(1);
  expect(refused.output).toContain("this copy already has records");
  expect(refused.output).not.toMatch(privateContent);
  expect(await seen()).toEqual(before);
  expect(readFileSync(files.backup).equals(original)).toBe(true);
});

/** The records of a backup as its first part holds them. */
interface Contents {
  tables: Record<string, Record<string, unknown>[]>;
}

const secret = "Example secret";

/** What makes a backup of the same version one that Zaino never saves. Each group is tried in a copy of its own. */
const misfits: Record<string, (tables: Contents["tables"]) => void>[] = [
  {
    "an extra empty table": (tables) => (tables.wishes = []),
    "no table": (tables) => delete tables.lender_notes,
    "another name for a table": (tables) => {
      tables[secret] = tables.kits;
      delete tables.kits;
    },
  },
  {
    "sign-ins": (tables) => (tables.sessions = [{ token_hash: secret, person_id: tables.people[0].id, expires_at: 9_999_999_999 }]),
    "agents": (tables) =>
      (tables.agents = [{ id: secret, person_id: tables.people[0].id, name: secret, key_hash: secret, expires_at: 9_999_999_999 }]),
    "requests of agents": (tables) => (tables.agent_requests = []),
    "open imports": (tables) => (tables.imports = []),
  },
  {
    "no column with a default in a later row": (tables) => delete tables.items.at(-1)!.last_change,
    "an extra column in a later row": (tables) => (tables.items.at(-1)![secret] = secret),
    "no column that can be empty in any row": (tables) => tables.items.forEach((item) => delete item.location),
    "another name for a column": (tables) =>
      tables.people.forEach((person) => {
        person["name) SELECT 1 --"] = person.name;
        delete person.name;
      }),
  },
];

test("a backup with other tables or columns leaves an empty copy empty, which then takes an ordinary one", async ({ recovery, provider, playwright }) => {
  const { files, source, empty, views, credentials } = recovery;
  const [records, ...photos] = open(files.backup, createPrivateKey(readFileSync(files.unlockKey)));
  const saveKey = createPublicKey(readFileSync(files.saveKey));
  using copies = new DisposableStack();
  const states = await Promise.all(
    misfits.map(async (group) => {
      const copy = copies.use(copyOf(empty));
      for (const [misfit, change] of Object.entries(group)) {
        const contents: Contents = JSON.parse(String(records));
        change(contents.tables);
        const backup = join(files.directory, `${misfit}.backup`);
        await seal(backup, saveKey, Readable.from([Buffer.from(JSON.stringify(contents)), ...photos]));
        const refused = await startScript("backup:restore", copy.path, files.unlockKey, backup);
        expect.soft(refused.status, misfit).toBe(1);
        expect.soft(refused.output, misfit).toContain("Nothing was restored, because the backup does not have exactly the tables and columns");
        expect.soft(refused.output, misfit).not.toMatch(privateContent);
      }
      // Only a copy without records takes a backup, and each restore stores its own photos. So the refused ones left nothing.
      const restored = await startScript("backup:restore", copy.path, files.unlockKey, files.backup);
      expect.soft(restored.status, restored.output).toBe(0);
      expect.soft(storedPhotos({ state: copy.path })).toBe(storedPhotos({ state: source }));
      return copy.path;
    }),
  );

  await using app = await startApp(states[1], provider);
  const requests = await playwright.request.newContext({ baseURL: app.url, extraHTTPHeaders: { origin: app.url } });
  expect((await requests.get("/kits", { headers: { cookie: `__Host-session=${credentials.session}` } })).status()).toBe(401);
  await expect(openClient(app, credentials.key)).rejects.toThrow();
  await signInDirectly(requests, "Ada");
  expect(await viewsOf(app, requests)).toEqual(views.ada);
  await requests.dispose();
});

test("a restore that fails halfway leaves nothing behind, and takes no photos from another one", async ({ recovery }) => {
  const { files, source, empty } = recovery;
  using copy = copyOf(empty);
  const state = { state: copy.path };
  alter(state, "d1/miniflare-D1DatabaseObject", "CREATE TRIGGER full BEFORE INSERT ON lender_notes BEGIN SELECT RAISE(ABORT, 'full'); END");

  const failed = runScript("backup:restore", copy.path, files.unlockKey, files.backup);
  expect(failed.status).toBe(1);
  expect(failed.output).toContain("full");
  expect(failed.output).not.toMatch(/Ada|Dia|Fay|Gil|Example/);
  expect(storedPhotos(state)).toBe(0);

  // The first of two restores at once takes so long to add the records that the other one still finds the copy empty.
  const slow = "SELECT count(*) FROM items a, items b, items c, (SELECT 1 FROM items LIMIT 60)";
  alter(state, "d1/miniflare-D1DatabaseObject", `DROP TRIGGER full; CREATE TRIGGER slow BEFORE INSERT ON lender_notes BEGIN ${slow}; END`);
  const both = await Promise.all([1, 2].map(() => startScript("backup:restore", copy.path, files.unlockKey, files.backup)));
  expect(both.map(({ status }) => status).sort()).toEqual([0, 1]);
  expect(storedPhotos(state)).toBe(storedPhotos({ state: source }));
});

test("a backup is saved whole or not at all, and never over another file", async ({ recovery }) => {
  const { files, source, empty } = recovery;
  using copy = copyOf(source);
  const state = { state: copy.path };
  const second = join(files.directory, "second.backup");

  const kept = readFileSync(files.backup);
  const refused = runScript("backup:save", copy.path, files.saveKey, files.backup);
  expect(refused.status).toBe(1);
  expect(refused.output).toContain("file already exists");
  expect(readFileSync(files.backup).equals(kept)).toBe(true);

  alter(state, "r2/miniflare-R2BucketObject", "DELETE FROM _mf_objects");
  const withoutPhotos = runScript("backup:save", copy.path, files.saveKey, second);
  expect(withoutPhotos.status).toBe(1);
  expect(withoutPhotos.output).toMatch(/Nothing was saved, because the photo of \/items\/[\da-f-]{36} is missing/);
  expect(withoutPhotos.output).not.toMatch(privateContent);
  expect(existsSync(second)).toBe(false);

  using mistyped = temporaryState();
  for (const [script, key, file] of [["backup:save", files.saveKey, second], ["backup:restore", files.unlockKey, files.backup]] as const) {
    const nowhere = runScript(script, mistyped.path, key, file);
    expect(nowhere.status).toBe(1);
    expect(nowhere.output).toContain("There is no Zaino database here");
  }
  // Whoever mixes up the two keys would otherwise keep the wrong one away from this computer.
  const mixedUp = runScript("backup:save", copy.path, files.unlockKey, second);
  expect(mixedUp.status).toBe(1);
  expect(mixedUp.output).toContain("unlock.key is not a save key");
  expect(existsSync(second)).toBe(false);

  using older = copyOf(empty);
  alter({ state: older.path }, "d1/miniflare-D1DatabaseObject", "DELETE FROM d1_migrations WHERE name LIKE '0013%'");
  const misfit = runScript("backup:restore", older.path, files.unlockKey, files.backup);
  expect(misfit.status).toBe(1);
  expect(misfit.output).toContain("up to 0013_held_pieces.sql");
});

test("a database whose tables were changed by hand gives no backup, because no copy would take it", async ({ recovery }) => {
  const { files, source } = recovery;
  using copy = copyOf(source);
  const backup = join(files.directory, "changed.backup");
  for (const change of ["CREATE TABLE scratch (note TEXT)", "DROP TABLE scratch; ALTER TABLE kits ADD COLUMN scratch TEXT"]) {
    alter({ state: copy.path }, "d1/miniflare-D1DatabaseObject", change);
    const refused = runScript("backup:save", copy.path, files.saveKey, backup);
    expect.soft(refused.status, change).toBe(1);
    expect.soft(refused.output, change).toContain("Nothing was saved, because this database does not have exactly the tables and columns");
    expect.soft(refused.output, change).not.toMatch(privateContent);
    expect.soft(existsSync(backup), change).toBe(false);
  }
});

test("a backup has its name only once it is whole, even if the computer stops while it is saved", async () => {
  using directory = temporaryState();
  const path = join(directory.path, "zaino.backup");
  const { saveKey, unlockKey } = createKeys();
  async function* parts() {
    yield Buffer.from("records");
    expect(readdirSync(directory.path)).toEqual(["zaino.backup.partial"]);
    yield Buffer.from("photo");
  }
  await seal(path, createPublicKey(saveKey), parts());
  expect(readdirSync(directory.path)).toEqual(["zaino.backup"]);
  expect([...open(path, createPrivateKey(unlockKey))].map(String)).toEqual(["records", "photo"]);
});

test("the backup file alone shows nothing, and no key replaces another", async ({ recovery }) => {
  const { files, credentials } = recovery;
  const [saveKey, unlockKey, backup] = [files.saveKey, files.unlockKey, files.backup].map((path) => readFileSync(path));
  const keyBody = (pem: Buffer) => Buffer.from(pem.toString().split("\n")[1], "base64");
  // The last 32 bytes of either key are the key itself.
  const secrets = [keyBody(saveKey).subarray(-32), keyBody(unlockKey).subarray(-32), redPhoto.buffer.subarray(0, 40), bluePhoto.buffer.subarray(-40)];
  for (const secret of [...secrets, "Example", "Ada", "people", "photo_key", credentials.session, credentials.key]) {
    expect(backup.includes(secret)).toBe(false);
  }

  const third = join(files.directory, "third.key");
  for (const [save, unlock] of [[third, files.unlockKey], [files.saveKey, third]]) {
    const refused = makeKeys(save, unlock);
    expect(refused.status).toBe(1);
    expect(refused.output).toContain("file already exists");
    expect(existsSync(third), "half of a pair").toBe(false);
  }
  expect(readFileSync(files.saveKey).equals(saveKey)).toBe(true);
  expect(readFileSync(files.unlockKey).equals(unlockKey)).toBe(true);
});
