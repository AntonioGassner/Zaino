import type { APIRequestContext } from "@playwright/test";
import { once } from "node:events";
import { request as startRequest, type IncomingMessage } from "node:http";
import { runScript, type App } from "./support/app.ts";
import {
  addItem,
  addItemDirectly,
  addKitDirectly,
  addNoteDirectly,
  addSpace,
  bluePhoto,
  choosePhoto,
  expect,
  expectColour,
  fact,
  giveAccess,
  hiddenFields,
  itemEntry,
  openAddForm,
  openForm,
  openSplitForm,
  personalCode,
  recordsOf,
  redPhoto,
  signIn,
  test,
} from "./support/test.ts";

test("npm run space:add starts a club and a stash with their first administrators while the app runs", async ({ app, cy, dia }) => {
  const [cysCode, diasCode] = [await personalCode(cy), await personalCode(dia)];

  const club = runScript("space:add", app.state, "association", "Dia's Example Club; 'Alpine'", diasCode, cysCode);
  const stash = runScript("space:add", app.state, "stash", "Example Stash", diasCode);
  const mistakes = [
    runScript("space:add", app.state, "association", "Nobody's Club", diasCode, "guess"),
    runScript("space:add", app.state, "association", "Nobody's Club"),
    runScript("space:add", app.state, "expedition", "Nobody's Club", diasCode),
  ];

  expect(club).toMatchObject({ status: 0, output: expect.stringContaining("Dia's Example Club; 'Alpine'") });
  expect(stash.status).toBe(0);
  expect(mistakes.map(({ status }) => status)).toEqual([1, 1, 1]);
  expect(mistakes[0].output).toContain("Nothing was added.");
  const spaces = await (await dia.get("/spaces")).text();
  expect(spaces).toMatch(/Dia&#39;s Example Club; &#39;Alpine&#39;.*Association · Administrator.*Example Stash.*Stash · Administrator/s);
  expect(spaces.match(/<li>/g)).toHaveLength(2);
  expect((await (await cy.get("/spaces")).text()).match(/<li>/g)).toHaveLength(1);
});

test("Dia gives Cy access to her club and stash, which Cy sees apart from personal gear and without other clubs", async ({
  page,
  app,
  bo,
  cy,
  dia,
}) => {
  await addSpace(app, "association", "Example Club", dia);
  await addSpace(app, "stash", "Example Stash", dia);
  await addSpace(app, "association", "Another Club", bo);
  await addItemDirectly(cy, { name: "Example lamp" });

  await signIn(page, "Dia");
  for (const [name, role] of [["Example Club", "Contributor"], ["Example Stash", "Administrator"]] as const) {
    await page.getByRole("link", { name: "Associations and stashes" }).click();
    await page.getByRole("link", { name }).click();
    await page.getByRole("link", { name: "Access" }).click();
    await page.getByLabel("Personal code").fill(await personalCode(cy));
    await page.getByLabel("Role").selectOption(role);
    await page.getByRole("button", { name: "Give access" }).click();
    await expect(page.getByRole("listitem")).toHaveText([/^Cy.*/, /^Dia.*Administrator/]);
    await expect(page.getByRole("listitem").first()).toContainText(role);
    await page.getByRole("link", { name: "Inventory" }).click();
  }
  await page.getByRole("button", { name: "Sign out" }).click();

  await signIn(page, "Cy");
  await expect(page.getByRole("listitem")).toHaveText([/Example lamp/]);
  await page.getByRole("link", { name: "Associations and stashes" }).click();
  await expect(page.getByRole("listitem")).toHaveText(["Example ClubAssociation · Contributor", "Example StashStash · Administrator"]);
  await page.getByRole("link", { name: "Example Club" }).click();
  await expect(page.getByRole("heading", { name: "Example Club" })).toBeVisible();
  await expect(page.getByText("No items yet")).toBeVisible();
});

test("Dia maintains a counted club item and its photo, and the club owns it without Dia having it", async ({ page, app, dia }) => {
  const club = await addSpace(app, "association", "Example Club", dia);
  await signIn(page, "Dia");
  await addItem(page, "Example helmet", { association: club, count: "4", weight: "300", condition: "Good", photo: redPhoto });
  const helmets = new URL(page.url()).pathname;
  await expect(fact(page, "Owner")).toHaveText("Example Club");
  await expect(page.getByLabel("Who has it")).toHaveCount(0);

  await page.getByLabel("How many identical").fill("5");
  await page.getByLabel("Where it is").fill("Example shed");
  await page.getByLabel("Condition").last().selectOption("Worn");
  await choosePhoto(page, bluePhoto);
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(fact(page, "Count")).toHaveText("5");
  await page.getByRole("button", { name: "I have just seen it" }).click();

  await expect(fact(page, "Last checked")).not.toHaveText("No sighting confirmed");
  await expect(fact(page, "Owner")).toHaveText("Example Club");
  await expect(fact(page, "Last recorded holder")).toHaveText("Unknown");
  await expect(fact(page, "Condition")).toHaveText("Worn");
  await expectColour(page.getByRole("img", { name: "Photo of Example helmet" }), "blue");
  await page.getByRole("link", { name: "Example Club" }).click();
  await expect(page.getByText("1500 g known, 0 weights missing")).toBeVisible();
  await expect(page.getByRole("listitem")).toHaveText(["Example helmet5 pieces · Worn1500 g"]);
  await page.getByRole("link", { name: "Inventory" }).click();
  await expect(page.getByText("No items yet")).toBeVisible();

  // The form of a personal item has this field. An association's item must not get a holder from it.
  await dia.post(helmets, { form: { ...(await openForm(dia, helmets)), ...itemEntry({ name: "Example helmet", holder: "owner" }) } });
  expect(await (await dia.get(helmets)).text()).toContain("<dt>Last recorded holder</dt><dd>Unknown</dd>");
});

test("Cy checks a club item and updates its condition, and it stays where it is", async ({ page, app, cy, dia }) => {
  const club = await addSpace(app, "association", "Example Club", dia);
  await giveAccess(dia, club, cy);
  const known = { name: "Example rope", count: "2", weight: "3600", condition: "good", location: "Example shed" };
  const ropes = await addItemDirectly(dia, known, redPhoto, club);
  await signIn(page, "Cy");
  await page.goto(club);
  await expect(page.getByText("7200 g known, 0 weights missing")).toBeVisible();
  await page.getByRole("link", { name: "Example rope" }).click();
  await expectColour(page.getByRole("img", { name: "Photo of Example rope" }), "red");

  await page.getByRole("button", { name: "I have just seen it" }).click();
  await expect(fact(page, "Last checked")).not.toHaveText("No sighting confirmed");
  await page.getByLabel("Condition of all 2 pieces").selectOption("Worn");
  await page.getByRole("button", { name: "Save condition" }).click();

  await expect(fact(page, "Condition")).toHaveText("Worn");
  await expect(fact(page, "Location")).toHaveText("Example shed");
  await expect(fact(page, "Count")).toHaveText("2");
  expect(await (await dia.get(ropes)).text()).toContain("<dt>Condition</dt><dd>Worn</dd>");
});

test("a condition form opened before the item changed saves nothing, and neither does an unknown condition", async ({ app, cy, dia }) => {
  const club = await addSpace(app, "association", "Example Club", dia);
  await giveAccess(dia, club, cy);
  const drill = await addItemDirectly(dia, { name: "Example drill" }, undefined, club);
  const [cysForm, diasForm] = [await openForm(cy, drill), await openForm(dia, drill)];
  const form = { ...cysForm, condition: "good" };
  const save = (condition: object) => cy.post(`${drill}/condition`, { form: { ...form, ...condition } });

  expect((await save({ condition: "lost" })).status()).toBe(400);
  await dia.post(drill, { form: { ...diasForm, ...itemEntry({ name: "Example drill", condition: "broken" }) } });
  const stale = await save({});
  expect(stale.status()).toBe(409);
  expect(await stale.text()).toContain("Nothing was saved, because the item changed after you opened this page.");
  expect(await (await dia.get(drill)).text()).toContain("<dt>Condition</dt><dd>Broken</dd>");

  const again = { ...(await openForm(cy, drill)), condition: "good" };
  const beforeCy = await openForm(dia, drill);
  for (const _ of [1, 2]) expect((await cy.post(`${drill}/condition`, { form: again })).status()).toBe(200);
  expect((await dia.post(drill, { form: { ...beforeCy, ...itemEntry({ name: "Example drill" }) } })).status()).toBe(409);
  expect(await (await dia.get(drill)).text()).toContain("<dt>Condition</dt><dd>Good</dd>");
});

test("a split or a sighting from a page opened before the item changed is refused", async ({ app, cy, dia }) => {
  const club = await addSpace(app, "association", "Example Club", dia);
  await giveAccess(dia, club, cy);
  const known = { name: "Example sling", count: "4", condition: "good", location: "Example shed" };
  const slings = await addItemDirectly(dia, known, undefined, club);
  const [split, cysPage] = [{ ...(await openSplitForm(dia, slings)), pieces: "2", condition: "good" }, await openForm(cy, slings)];

  await cy.post(`${slings}/condition`, { form: { ...cysPage, condition: "broken" } });
  const refusedSplit = await dia.post(`${slings}/split`, { form: split });
  const refusedSighting = await cy.post(`${slings}/sighting`, { form: cysPage });

  expect(refusedSplit.status()).toBe(409);
  expect(await refusedSplit.text()).toContain("the item changed");
  expect(refusedSighting.status()).toBe(409);
  expect(await refusedSighting.text()).toContain("Nothing was saved, because the item changed after you opened this page.");
  expect(await (await dia.get(slings)).text()).toMatch(/<dt>Condition<\/dt><dd>Broken.*No sighting confirmed.*<dt>Count<\/dt><dd>4</s);
  expect((await (await dia.get(club)).text()).match(/<li>/g)).toHaveLength(1);
});

test("Cy cannot manage access, items or kits of the club and the stash by direct request", async ({ app, ada, bo, cy, dia }) => {
  const club = await addSpace(app, "association", "Example Club", dia);
  const stash = await addSpace(app, "stash", "Example Stash", dia);
  for (const space of [club, stash]) {
    await giveAccess(dia, space, cy);
    await giveAccess(dia, space, ada, "administrator");
  }
  const ropes = await addItemDirectly(dia, { name: "Example rope", count: "2", location: "Example shed" }, redPhoto, club);
  const kit = await addKitDirectly(dia, "Example kit", [ropes], club);
  const before = await recordsOf(dia, [club, ropes, kit, `${club}/kits`, `${club}/access`, `${stash}/access`]);
  const change = { ...(await openForm(dia, ropes)), ...itemEntry({ name: "Taken" }) };

  for (const space of [club, stash]) {
    expect((await cy.get(`${space}/access`)).status()).toBe(403);
    for (const person of [bo, cy]) {
      const form = { person: await personalCode(person), role: "administrator" };
      expect((await cy.post(`${space}/access`, { form })).status()).toBe(403);
    }
    for (const person of [ada, cy, dia]) {
      const form = { person: await personalCode(person) };
      expect((await cy.post(`${space}/access/revoke`, { form })).status()).toBe(403);
    }
  }
  for (const [path, form] of [
    [ropes, change],
    [`${ropes}/split`, { ...change, pieces: "1" }],
    [kit, { ...(await openForm(dia, kit)), name: "Taken" }],
  ] as const) {
    expect((await cy.post(path, { form })).status()).toBe(403);
  }
  for (const path of ["items/new", "kits/new"]) expect((await cy.get(`${club}/${path}`)).status()).toBe(403);
  expect((await cy.post("/items", { form: { ...(await openAddForm(dia, club)), ...itemEntry({ name: "Taken" }) } })).status()).toBe(403);
  expect((await cy.post("/kits", { form: { ...(await openForm(dia, `${club}/kits/new`)), name: "Taken" } })).status()).toBe(403);

  expect(await recordsOf(dia, Object.keys(before))).toEqual(before);
  for (const path of [ropes, kit, club]) expect(await (await cy.get(path)).text()).not.toMatch(/Save changes|Split off|Add an item|Access/);
});

test("two club kits reuse one counted item, whose weight counts once, and take no gear from elsewhere", async ({ page, app, bo, dia }) => {
  const club = await addSpace(app, "association", "Example Club", dia);
  const other = await addSpace(app, "association", "Example Diving Club", dia);
  const slings = await addItemDirectly(dia, { name: "Example sling", count: "3", weight: "50" }, undefined, club);
  await signIn(page, "Dia");
  for (const name of ["Example summer kit", "Example winter kit"]) {
    await page.goto(club);
    await page.getByRole("link", { name: "Kits" }).click();
    await page.getByRole("link", { name: "Make a kit" }).click();
    await page.getByLabel("Name").fill(name);
    await page.getByRole("checkbox", { name: "Example sling" }).check();
    await page.getByRole("button", { name: "Make kit" }).click();
    await expect(page.getByText("150 g known, 0 weights missing")).toBeVisible();
  }
  const kit = new URL(page.url()).pathname;
  await page.getByRole("link", { name: "Kits" }).click();
  await expect(page.getByRole("listitem")).toHaveText(["Example summer kit", "Example winter kit"]);
  await page.getByRole("link", { name: "Example Club" }).click();
  await expect(page.getByText("150 g known, 0 weights missing")).toBeVisible();
  await expect(page.getByRole("listitem")).toHaveCount(1);

  const before = await recordsOf(dia, [club, `${club}/kits`, kit]);
  const strangers = [
    await addItemDirectly(dia, { name: "Example private lamp" }),
    await addItemDirectly(bo, { name: "Example private pot" }),
    await addItemDirectly(dia, { name: "Example fin" }, undefined, other),
  ];
  for (const stranger of strangers) {
    const itemId = stranger.replace("/items/", "");
    for (const [path, opened] of [["/kits", `${club}/kits/new`], [kit, kit]] as const) {
      const form = { ...(await openForm(dia, opened)), name: "Changed", "items[]": itemId };
      const refusal = await dia.post(path, { form });
      expect(refusal.status()).toBe(400);
      expect(await refusal.text()).not.toMatch(/private|fin/);
    }
  }
  expect(await recordsOf(dia, Object.keys(before))).toEqual(before);
  expect(await (await dia.get("/kits")).text()).toContain("No kits yet");
  expect(await (await dia.get(slings)).text()).toContain("<dt>Count</dt><dd>3</dd>");
});

test("Dia corrects a mistaken owner between two clubs, and each inventory and kit follows", async ({ page, app, cy, dia }) => {
  const club = await addSpace(app, "association", "Example Club", dia);
  await addSpace(app, "association", "Example Diving Club", dia);
  const fins = await addItemDirectly(dia, { name: "Example fin", count: "2", weight: "400", location: "Example shed" }, redPhoto, club);
  const kit = await addKitDirectly(dia, "Example kit", [fins], club);
  await giveAccess(dia, club, cy);
  const [staleKit, staleItem] = [await openForm(dia, kit), await openForm(dia, fins)];
  await signIn(page, "Dia");
  await page.goto(fins);

  await page.getByLabel("Right owner").selectOption("Example Diving Club");
  await page.getByRole("button", { name: "Correct the owner" }).click();

  await expect(fact(page, "Owner")).toHaveText("Example Diving Club");
  await expect(fact(page, "Location")).toHaveText("Example shed");
  await expectColour(page.getByRole("img", { name: "Photo of Example fin" }), "red");
  await page.getByRole("link", { name: "Example Diving Club" }).click();
  await expect(page.getByRole("listitem")).toHaveText(["Example fin2 pieces800 g"]);
  await expect(page.getByText("800 g known, 0 weights missing")).toBeVisible();
  for (const path of [club, kit]) {
    await page.goto(path);
    await expect(page.locator("body")).not.toContainText("Example fin");
  }
  expect((await cy.get(fins)).status()).toBe(404);
  expect((await cy.get(`${fins}/photo`)).status()).toBe(404);
  const itemId = fins.replace("/items/", "");
  const refusedKit = await dia.post(kit, { form: { ...staleKit, name: "Example kit", "items[]": itemId } });
  expect(refusedKit.status()).toBe(409);
  expect(await refusedKit.text()).toContain("Nothing was saved, because the kit changed after you opened this page.");
  expect(hiddenFields(await refusedKit.text()).seen).toBe((await openForm(dia, kit)).seen);
  expect((await dia.post(kit, { form: { ...staleKit, name: "Example kit" } })).status()).toBe(409);
  expect((await dia.post(fins, { form: { ...staleItem, ...itemEntry({ name: "Changed" }) } })).status()).toBe(409);
});

test("an owner is corrected only between clubs that the person administers", async ({ app, ada, bo, cy, dia }) => {
  const club = await addSpace(app, "association", "Example Club", dia);
  const contributed = await addSpace(app, "association", "Example Diving Club", ada);
  await giveAccess(ada, contributed, dia);
  await giveAccess(dia, club, cy);
  const another = await addSpace(app, "association", "Another Club", bo);
  const stash = await addSpace(app, "stash", "Example Stash", dia);
  const rope = await addItemDirectly(dia, { name: "Example rope" }, undefined, club);
  const diasLamp = await addItemDirectly(dia, { name: "Example lamp" });
  const adasPot = await addItemDirectly(ada, { name: "Example pot" });
  const bosDrill = await addItemDirectly(bo, { name: "Example drill" }, undefined, another);
  const adasFin = await addItemDirectly(ada, { name: "Example fin" }, undefined, contributed);
  const before = [
    await recordsOf(dia, ["/", club, rope, diasLamp, contributed]),
    await recordsOf(ada, ["/", adasPot, adasFin]),
    await recordsOf(bo, [another, bosDrill]),
  ];
  const id = (space: string) => space.replace("/spaces/", "");
  const change = { seen: "", change: crypto.randomUUID() };
  const correct = (person: typeof dia, item: string, owner: string) => person.post(`${item}/owner`, { form: { ...change, owner } });

  const [adasCode, diasCode] = [await personalCode(ada), await personalCode(dia)];
  const answers = new Set<string>();
  for (const owner of [id(another), id(contributed), id(stash), adasCode, diasCode, crypto.randomUUID()]) {
    const refusal = await correct(dia, rope, owner);
    expect(refusal.status()).toBe(400);
    answers.add((await refusal.text()).replace(/name="(id|change)" value="[^"]*"/g, ""));
  }
  expect(answers.size).toBe(1);
  expect([...answers][0]).not.toMatch(/Another Club|Ada/);
  for (const [person, item, status] of [
    [dia, adasPot, 404],
    [dia, bosDrill, 404],
    [bo, rope, 404],
    [dia, diasLamp, 403],
    [dia, adasFin, 403],
    [cy, rope, 403],
  ] as const) {
    const refusal = await correct(person, item, id(club));
    expect(refusal.status()).toBe(status);
    expect(await refusal.text()).not.toMatch(/Ada|Example/);
  }

  expect([
    await recordsOf(dia, Object.keys(before[0])),
    await recordsOf(ada, Object.keys(before[1])),
    await recordsOf(bo, Object.keys(before[2])),
  ]).toEqual(before);
});

test("an owner correction sent twice at once answers both times with the corrected item", async ({ app, dia }) => {
  const club = await addSpace(app, "association", "Example Club", dia);
  const right = await addSpace(app, "association", "Example Diving Club", dia);
  const fins = await Promise.all([1, 2, 3, 4].map(() => addItemDirectly(dia, { name: "Example fin" }, undefined, club)));

  const answers = await Promise.all(
    fins.flatMap((fin) => {
      const form = { seen: "", change: crypto.randomUUID(), owner: right.replace("/spaces/", "") };
      return [1, 2].map(() => dia.post(`${fin}/owner`, { form }));
    }),
  );

  for (const answer of answers) {
    expect(answer.status()).toBe(200);
    expect(await answer.text()).toContain("<dt>Owner</dt><dd>Example Diving Club</dd>");
  }
});

test("sending one owner correction twice corrects once, and an older form undoes nothing", async ({ app, dia }) => {
  const club = await addSpace(app, "association", "Example Club", dia);
  const right = await addSpace(app, "association", "Example Diving Club", dia);
  const fins = await addItemDirectly(dia, { name: "Example fin" }, undefined, club);
  const form = { seen: "", change: crypto.randomUUID(), owner: right.replace("/spaces/", "") };
  await dia.post(`${fins}/owner`, { form });
  const kit = await addKitDirectly(dia, "Example kit", [fins], right);

  expect((await dia.post(`${fins}/owner`, { form })).status()).toBe(200);
  const stale = { ...form, change: crypto.randomUUID(), owner: club.replace("/spaces/", "") };
  expect((await dia.post(`${fins}/owner`, { form: stale })).status()).toBe(409);

  expect(await (await dia.get(kit)).text()).toMatch(/<ul.*Example fin.*<\/ul>/s);
  expect(await (await dia.get(club)).text()).toContain("No items yet");
});

/** Everything about Example Club and Example Stash that one of their members could open. */
async function fillSpaces(app: App, dia: APIRequestContext, cy: APIRequestContext) {
  const club = await addSpace(app, "association", "Example Club", dia);
  const stash = await addSpace(app, "stash", "Example Stash", dia);
  for (const space of [club, stash]) await giveAccess(dia, space, cy);
  const rope = await addItemDirectly(dia, { name: "Example rope", count: "2" }, redPhoto, club);
  const kit = await addKitDirectly(dia, "Example kit", [rope], club);
  const note = await addNoteDirectly(dia, "Example drill", club);
  const shown = [club, `${club}/kits`, `${club}/notes`, `${club}/items/without-photo`, rope, kit, stash];
  const managed = [...[club, stash].map((space) => `${space}/access`), `${club}/items/new`, `${club}/kits/new`, note];
  const cysCode = await personalCode(cy);
  const change = { ...(await openForm(dia, rope)), ...itemEntry({ name: "Taken" }), pieces: "1" };
  const taken = { ...change, name: "Taken", lender: "Taken", gear: "Taken", person: cysCode, role: "administrator" };
  const changes = [
    ...[club, stash].flatMap((space) => [`${space}/access`, `${space}/access/revoke`]),
    ...["", "/split", "/sighting", "/condition", "/owner"].map((action) => rope + action),
    kit,
    note,
  ];
  return { club, stash, rope, reads: [...shown, ...managed, `${rope}/photo`], changes, taken, records: [...shown, ...managed] };
}

test("Bo's role in another club and a signed-out caller open nothing of the club and the stash", async ({ app, bo, cy, dia, request }) => {
  await addSpace(app, "association", "Another Club", bo);
  const { club, reads, changes, taken, records } = await fillSpaces(app, dia, cy);
  const before = await recordsOf(dia, records);
  const signedOut = { headers: { origin: app.url, cookie: "__Host-session=guess" } };

  for (const [person, options, status] of [[bo, {}, 404], [request, signedOut, 401]] as const) {
    for (const refusal of [
      ...(await Promise.all(reads.map((path) => person.get(path, options)))),
      ...(await Promise.all(changes.map((path) => person.post(path, { ...options, form: taken })))),
    ]) {
      expect(refusal.status(), refusal.url()).toBe(status);
      expect(await refusal.text()).not.toMatch(/Example|Dia|Cy/);
    }
    const form = { ...taken, owner: club.replace("/spaces/", ""), id: crypto.randomUUID() };
    for (const path of ["/items", "/kits", "/notes"]) {
      expect((await person.post(path, { ...options, form })).status()).toBe(status === 404 ? 409 : 401);
    }
  }

  expect(await recordsOf(dia, records)).toEqual(before);
  const spaces = await (await bo.get("/spaces")).text();
  expect(spaces).toContain("Another Club");
  expect(spaces).not.toContain("Example");
});

test("once Dia takes back both grants, Cy's session opens and changes nothing there", async ({ page, app, cy, dia, browser }) => {
  const { club, stash, rope, reads, changes, taken, records } = await fillSpaces(app, dia, cy);
  const context = await browser.newContext({ baseURL: app.url, storageState: await cy.storageState() });
  const cysPage = await context.newPage();
  const keptPage = await context.newPage();
  await keptPage.goto(club);
  await expect(keptPage.getByText("2 weights missing")).toBeVisible();
  await cysPage.goto(rope);
  await expect(cysPage.getByRole("img", { name: "Photo of Example rope" })).toBeVisible();
  await cysPage.getByRole("link", { name: "Inventory" }).click();
  await expect(cysPage.getByRole("heading", { name: "Cy's inventory" })).toBeVisible();
  await signIn(page, "Dia");

  await page.goto(`${club}/access`);
  await page.getByRole("button", { name: "Revoke access of Cy" }).click();
  await expect(page.getByRole("listitem")).toHaveText([/^Dia/]);
  expect((await cy.get(club)).status()).toBe(404);
  expect(await (await cy.get("/spaces")).text()).toMatch(/Example Stash.*Contributor/s);
  expect((await cy.get(stash)).status()).toBe(200);

  await page.goto(`${stash}/access`);
  await page.getByRole("button", { name: "Revoke access of Cy" }).click();
  await expect(page.getByRole("listitem")).toHaveText([/^Dia/]);
  const before = await recordsOf(dia, records);
  for (const refusal of [
    ...(await Promise.all(reads.map((path) => cy.get(path)))),
    ...(await Promise.all(changes.map((path) => cy.post(path, { form: taken })))),
  ]) {
    expect(refusal.status(), refusal.url()).toBe(404);
    expect(await refusal.text()).not.toMatch(/Example|Dia/);
  }
  expect(await recordsOf(dia, records)).toEqual(before);
  expect(await (await cy.get("/")).text()).toContain("No items yet");
  expect(await (await cy.get("/spaces")).text()).not.toContain("Example");

  // The test browser fetches a page again on going back. Others may show the copy that they kept, and then say so.
  await keptPage.evaluate(() => dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })));
  await expect(keptPage.getByRole("heading", { name: "Not found" })).toBeVisible();
  await cysPage.goBack();
  await expect(cysPage.getByRole("heading", { name: "Not found" })).toBeVisible();
  await expect(cysPage.locator("body")).not.toContainText("Example");
  await context.close();
});

test("an administrator whose access ends while their grant is still arriving gives nobody access", async ({ app, cy, dia }) => {
  const club = await addSpace(app, "association", "Example Club", dia);
  await giveAccess(dia, club, cy, "administrator");
  const cysCode = await personalCode(cy);
  const { cookies } = await cy.storageState();
  const body = `person=${cysCode}&role=administrator`;
  const grant = startRequest(`${app.url}${club}/access`, {
    method: "POST",
    headers: {
      origin: app.url,
      cookie: cookies.map(({ name, value }) => `${name}=${value}`).join("; "),
      "content-type": "application/x-www-form-urlencoded",
      "content-length": body.length,
    },
  });
  const answered = once(grant, "response") as Promise<[IncomingMessage]>;
  grant.write(body.slice(0, 1));
  // By the time that these are answered, the app has long begun with the grant.
  for (const _ of [1, 2, 3]) expect((await cy.get(`${club}/access`)).status()).toBe(200);

  expect((await dia.post(`${club}/access/revoke`, { form: { person: cysCode } })).status()).toBe(200);
  grant.end(body.slice(1));

  const [answer] = await answered;
  answer.resume();
  expect(answer.statusCode).toBe(404);
  expect((await cy.get(club)).status()).toBe(404);
  expect(await (await dia.get(`${club}/access`)).text()).not.toContain(cysCode);
});

test("an administrator who becomes a contributor is shown the club, not a refusal", async ({ app, cy, dia }) => {
  const club = await addSpace(app, "association", "Example Club", dia);
  await giveAccess(dia, club, cy, "administrator");

  const changed = await dia.post(`${club}/access`, { form: { person: await personalCode(dia), role: "contributor" } });

  expect(changed.status()).toBe(200);
  expect(await changed.text()).toContain("<h1>Example Club</h1>");
  expect((await dia.get(`${club}/access`)).status()).toBe(403);
});

test("the only administrator can neither be removed nor become a contributor", async ({ app, cy, dia }) => {
  const club = await addSpace(app, "association", "Example Club", dia);
  await giveAccess(dia, club, cy);
  const access = `${club}/access`;
  const [cysCode, diasCode] = [await personalCode(cy), await personalCode(dia)];
  const before = await recordsOf(dia, [access]);

  for (const refusal of [
    await dia.post(`${access}/revoke`, { form: { person: diasCode } }),
    await dia.post(access, { form: { person: diasCode, role: "contributor" } }),
  ]) {
    expect(refusal.status()).toBe(409);
    expect(await refusal.text()).toContain("Example Club needs an administrator. Make someone else one first.");
  }
  for (const [form, problem] of [
    [{ person: "guess", role: "contributor" }, "Nobody here has this code."],
    [{ person: cysCode, role: "owner" }, "Choose one of the listed roles."],
  ] as const) {
    const refusal = await dia.post(access, { form });
    expect(refusal.status()).toBe(400);
    expect(await refusal.text()).toContain(problem);
  }
  expect(await recordsOf(dia, [access])).toEqual(before);

  await giveAccess(dia, club, cy, "administrator");
  expect((await dia.post(`${access}/revoke`, { form: { person: diasCode } })).status()).toBe(200);
  expect((await dia.get(club)).status()).toBe(404);
  expect(await (await cy.get(access)).text()).toMatch(/Cy.*Administrator/s);
  expect((await cy.post(`${access}/revoke`, { form: { person: cysCode } })).status()).toBe(409);
});
