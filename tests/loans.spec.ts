import { alter } from "./support/app.ts";
import {
  addItem,
  addItemDirectly,
  addKitDirectly,
  addNoteDirectly,
  addSpace,
  expect,
  expectColour,
  fact,
  giveAccess,
  itemEntry,
  lendDirectly,
  openForm,
  openSplitForm,
  personalCode,
  recordsOf,
  redPhoto,
  signIn,
  test,
} from "./support/test.ts";

test("Ada lends Bo two of six carabiners, still owns six, and has all six again once he returns them", async ({ page, bo }) => {
  await addItemDirectly(bo, { name: "Example pot", weight: "300" });
  const bosCode = await personalCode(bo);
  await signIn(page, "Ada");
  await addItem(page, "Example carabiner", { count: "6", weight: "50", condition: "Good", photo: redPhoto });
  await page.getByLabel("Who has it").selectOption("I have it");
  await page.getByLabel("Where it is").fill("Example shed");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(fact(page, "Availability")).toHaveText("Available");
  const carabiners = page.url();

  await page.getByRole("link", { name: "Lend" }).click();
  await page.getByLabel("How many").fill("2");
  await page.getByLabel("Personal code").fill(bosCode);
  await page.getByRole("button", { name: "Lend" }).click();

  await expect(fact(page, "Owner")).toHaveText("Ada");
  await expect(fact(page, "Count")).toHaveText("6, 4 on hand and 2 lent");
  await expect(fact(page, "Last recorded holder")).toHaveText("Ada: 4, Bo: 2");
  await expect(fact(page, "Availability")).toHaveText("Available, 4 of 6");
  await expect(fact(page, "Condition")).toHaveText("Good");
  await page.getByRole("link", { name: "Inventory" }).click();
  await expect(page.getByText("300 g known, 0 weights missing")).toBeVisible();
  await expect(page.getByRole("listitem")).toHaveText(["Example carabiner6 pieces · Good · 2 lent to Bo300 g"]);
  await page.getByRole("button", { name: "Sign out" }).click();

  await signIn(page, "Bo");
  await expect(page.getByText("300 g known, 0 weights missing")).toBeVisible();
  await expect(page.getByRole("listitem")).toHaveText([/Example pot/]);
  await page.getByRole("link", { name: "Borrowed gear" }).click();
  await expect(page.getByRole("listitem")).toHaveText(["Example carabiner2 pieces · Good · Owner: Ada100 g"]);
  await page.getByRole("link", { name: "Example carabiner" }).click();
  await expect(fact(page, "Count")).toHaveText("2");
  await page.getByRole("button", { name: "Record its return" }).click();
  await expect(page.getByText("You have not borrowed anything")).toBeVisible();
  await page.getByRole("link", { name: "Inventory" }).click();
  await page.getByRole("button", { name: "Sign out" }).click();

  await signIn(page, "Ada");
  await page.goto(carabiners);
  await expect(fact(page, "Count")).toHaveText("6");
  await expect(fact(page, "Last recorded holder")).toHaveText("Ada");
  await expect(fact(page, "Availability")).toHaveText("Available");
  await expect(page.locator("body")).not.toContainText("lent");
});

test("Bo hands Ada's lamp to Cy, who then has to return it, and neither Ada's older page nor Bo's undoes that", async ({
  page,
  ada,
  bo,
  cy,
}) => {
  const lamp = await addItemDirectly(ada, { name: "Example lamp", condition: "good", location: "Example shed" }, redPhoto);
  const loan = await lendDirectly(ada, lamp, { person: await personalCode(bo) });
  const bosForm = await openForm(bo, loan);
  await signIn(page, "Ada");
  await page.goto(lamp);
  await expect(fact(page, "Last recorded holder")).toHaveText("Bo");
  await expect(fact(page, "Availability")).toHaveText("Unavailable");
  await expect(fact(page, "Condition")).toHaveText("Good");

  const phone = await page.context().browser()!.newContext({ baseURL: new URL(page.url()).origin, storageState: await bo.storageState() });
  const bosPage = await phone.newPage();
  await bosPage.goto("/borrowed");
  await bosPage.getByRole("link", { name: "Example lamp" }).click();
  await bosPage.getByLabel("Personal code").fill(await personalCode(cy));
  await bosPage.getByRole("button", { name: "Hand over" }).click();
  await expect(bosPage.getByText("You have not borrowed anything")).toBeVisible();
  expect((await bo.get(loan)).status()).toBe(404);
  expect((await bo.get(`${loan}/photo`)).status()).toBe(404);
  await phone.close();

  await page.getByRole("button", { name: "Record return from Bo" }).click();
  await expect(page.getByRole("alert")).toContainText("Nothing was saved, because the loan changed after you opened this page.");
  await expect(page.getByRole("alert")).toContainText("Zaino cannot tell who is right");
  await expect(page.getByRole("alert")).not.toContainText("again");
  await expect(fact(page, "Last recorded holder")).toHaveText("Cy");
  const before = await recordsOf(cy, ["/borrowed", loan]);
  for (const action of ["return", "handover"]) {
    const conflict = await bo.post(`${loan}/${action}`, { form: { ...bosForm, person: await personalCode(bo), name: "" } });
    expect(conflict.status()).toBe(404);
    expect(await conflict.text()).not.toMatch(/Example|Ada|Cy/);
  }
  expect(await recordsOf(cy, Object.keys(before))).toEqual(before);
  await page.getByRole("link", { name: "Inventory" }).click();
  await page.getByRole("button", { name: "Sign out" }).click();

  await signIn(page, "Cy");
  await expect(page.getByText("No items yet")).toBeVisible();
  await page.getByRole("link", { name: "Borrowed gear" }).click();
  await page.getByRole("link", { name: "Example lamp" }).click();
  await expect(fact(page, "Owner")).toHaveText("Ada");
  await expect(fact(page, "Last recorded holder")).toHaveText("Cy");
  await expectColour(page.getByRole("img", { name: "Photo of Example lamp" }), "red");
  await expect(page.locator("body")).not.toContainText("Example shed");
  await page.getByRole("button", { name: "Record its return" }).click();
  await expect(page.getByText("You have not borrowed anything")).toBeVisible();

  // Ada had not said who has the lamp, but it came back to her.
  expect(await (await ada.get(lamp)).text()).toMatch(/holder<\/dt><dd>Ada<.*Availability<\/dt><dd>Available</s);
});

test("Bo cannot hand the lamp over with the page from before Cy gave it back, and then gives it to Fay, who has no account", async ({
  ada,
  bo,
  cy,
  dia,
}) => {
  const lamp = await addItemDirectly(ada, { name: "Example lamp" });
  const loan = await lendDirectly(ada, lamp, { person: await personalCode(bo) });
  const older = { ...(await openForm(bo, loan)), person: await personalCode(dia), name: "" };
  for (const [holder, next] of [[bo, cy], [cy, bo]]) {
    const form = { ...(await openForm(holder, loan)), person: await personalCode(next), name: "" };
    expect((await holder.post(`${loan}/handover`, { form })).status()).toBe(200);
  }

  const conflict = await bo.post(`${loan}/handover`, { form: older });
  expect(conflict.status()).toBe(409);
  expect(await conflict.text()).toContain("Nothing was saved, because the loan changed after you opened this page.");
  expect(await (await ada.get(lamp)).text()).toContain("<dt>Last recorded holder</dt><dd>Bo</dd>");
  expect((await dia.get(loan)).status()).toBe(404);

  const form = { ...(await openForm(bo, loan)), person: "", name: "Fay" };
  expect((await bo.post(`${loan}/handover`, { form })).status()).toBe(200);
  expect((await bo.get(loan)).status()).toBe(404);
  expect(await (await ada.get(lamp)).text()).toMatch(/holder<\/dt><dd>Fay<.*Record return from Fay/s);
});

test("sending one form of a loan twice does it once, also when it ends the sender's access", async ({ ada, bo, cy }) => {
  const slings = await addItemDirectly(ada, { name: "Example sling", count: "5" });
  const [bosCode, cysCode] = [await personalCode(bo), await personalCode(cy)];
  const opened = await openForm(ada, `${slings}/lend`);
  const lending = { ...opened, person: bosCode, name: "", pieces: "2" };
  const loan = `/loans/${opened.id}`;
  const twice = async (person: typeof ada, path: string, form: Record<string, string>) => {
    const answers = [...(await Promise.all([1, 2].map(() => person.post(path, { form })))), await person.post(path, { form })];
    expect(answers.map((answer) => answer.status())).toEqual([200, 200, 200]);
    return new Set(answers.map((answer) => new URL(answer.url()).pathname));
  };

  expect(await twice(ada, `${slings}/lend`, lending)).toEqual(new Set([slings]));
  expect(await (await ada.get(slings)).text()).toContain("<dd>5, 3 on hand and 2 lent</dd>");
  expect(await twice(bo, `${loan}/handover`, { ...(await openForm(bo, loan)), person: cysCode, name: "" })).toEqual(new Set(["/borrowed"]));
  expect(await twice(cy, `${loan}/return`, await openForm(cy, loan))).toEqual(new Set(["/borrowed"]));
  const again = await lendDirectly(ada, slings, { person: bosCode }, "4");
  const form = { seen: (await openForm(bo, again)).seen, change: crypto.randomUUID() };
  expect(await twice(ada, `${slings}${again}/return`, form)).toEqual(new Set([slings]));

  expect(await (await ada.get(slings)).text()).toContain("<dt>Count</dt><dd>5</dd>");
});

test("someone with two loans of one item is one holder of all their pieces", async ({ ada, bo }) => {
  const slings = await addItemDirectly(ada, { name: "Example sling", count: "8", holder: "owner" });
  const person = await personalCode(bo);
  const holder = async () => (await (await ada.get(slings)).text()).match(/holder<\/dt><dd>(.*?)</)![1];

  for (const pieces of ["2", "1"]) await lendDirectly(ada, slings, { person }, pieces);
  for (const pieces of ["1", "1"]) await lendDirectly(ada, slings, { name: "Fay" }, pieces);
  expect(await holder()).toBe("Ada: 3, Bo: 3, Fay: 2");

  const rope = await addItemDirectly(ada, { name: "Example rope", count: "2" });
  for (const pieces of ["1", "1"]) await lendDirectly(ada, rope, { person }, pieces);
  expect(await (await ada.get(rope)).text()).toContain("<dt>Last recorded holder</dt><dd>Bo</dd>");
});

test("Ada lends to Fay, who has no account, and records the return herself", async ({ page }) => {
  await signIn(page, "Ada");
  await addItem(page, "Example stove", { weight: "400" });
  await page.getByRole("link", { name: "Lend" }).click();
  await page.getByLabel("Or their name").fill("Fay");
  await page.getByRole("button", { name: "Lend" }).click();
  await expect(fact(page, "Owner")).toHaveText("Ada");
  await expect(fact(page, "Last recorded holder")).toHaveText("Fay");

  await page.getByRole("link", { name: "Inventory" }).click();
  await expect(page.getByText("400 g known, 0 weights missing")).toBeVisible();
  await expect(page.getByRole("listitem")).toHaveText(["Example stoveLent to Fay400 g"]);
  await page.getByRole("link", { name: "Lent gear" }).click();
  await expect(page.getByRole("heading", { level: 2 })).toHaveText(["Fay"]);
  await page.getByRole("link", { name: "Example stove" }).click();
  await page.getByRole("button", { name: "Record return from Fay" }).click();

  await expect(fact(page, "Last recorded holder")).toHaveText("Ada");
  await page.goto("/lent");
  await expect(page.getByText("Nothing is lent")).toBeVisible();
});

test("Ada records Gil's rope as borrowed, hands it to Bo, and it never counts as hers", async ({ page, ada, bo }) => {
  await addItemDirectly(ada, { name: "Example lamp", weight: "100" });
  await signIn(page, "Ada");
  await page.getByRole("link", { name: "Borrowed gear" }).click();
  await page.getByLabel("What you borrowed").fill("Example rope");
  await page.getByLabel("How many").fill("2");
  await page.getByLabel("Owner").fill("Gil");
  await page.getByRole("button", { name: "Record it" }).click();

  await expect(page.getByRole("listitem")).toHaveText(["Example rope2 pieces · Owner: GilUnknown weight"]);
  await page.getByRole("link", { name: "Example rope" }).click();
  await expect(fact(page, "Owner")).toHaveText("Gil");
  await expect(fact(page, "Last recorded holder")).toHaveText("Ada");
  const loan = new URL(page.url()).pathname;
  await page.getByRole("link", { name: "Inventory" }).click();
  await expect(page.getByText("100 g known, 0 weights missing")).toBeVisible();
  await expect(page.getByRole("listitem")).toHaveText([/Example lamp/]);

  const form = { ...(await openForm(ada, loan)), person: "", name: "Fay" };
  const lost = await ada.post(`${loan}/handover`, { form });
  expect(lost.status()).toBe(400);
  expect(await lost.text()).toContain("nobody could see this loan any more");
  await ada.post(`${loan}/handover`, { form: { ...form, name: "", person: await personalCode(bo) } });
  expect((await ada.get(loan)).status()).toBe(404);
  expect(await (await bo.get(loan)).text()).toMatch(/Owner<\/dt><dd>Gil<.*holder<\/dt><dd>Bo</s);
  expect(await (await bo.get("/")).text()).toContain("No items yet");
  expect((await bo.post(`${loan}/return`, { form: await openForm(bo, loan) })).status()).toBe(200);
  expect((await bo.get(loan)).status()).toBe(404);
});

test("nobody can lend, split off or stop counting pieces that are lent", async ({ ada, bo }) => {
  const sling = { name: "Example sling", count: "6", weight: "50" };
  const slings = await addItemDirectly(ada, sling);
  const person = await personalCode(bo);
  const stale = await openForm(ada, `${slings}/lend`);
  const loan = await lendDirectly(ada, slings, { person }, "2");
  const before = [await recordsOf(ada, ["/", slings, "/lent"]), await recordsOf(bo, ["/borrowed", loan])];
  const lend = async (change: object) => {
    const form = { ...(await openForm(ada, `${slings}/lend`)), person, name: "", pieces: "1", ...change };
    return (await ada.post(`${slings}/lend`, { form })).status();
  };

  for (const pieces of ["5", "9999"]) expect(await lend({ pieces })).toBe(409);
  expect(await lend({ ...stale, pieces: "4" })).toBe(409);
  for (const mistake of [
    { pieces: "0" },
    { pieces: "1.5" },
    { person: "", name: "" },
    { name: "Fay" },
    { person: "guess" },
    { person: await personalCode(ada) },
    { person: "", name: "x".repeat(201) },
  ]) {
    expect(await lend(mistake), JSON.stringify(mistake)).toBe(400);
  }
  expect((await ada.post(`${slings}/split`, { form: { ...(await openSplitForm(ada, slings)), pieces: "5" } })).status()).toBe(409);
  const fewer = await ada.post(slings, { form: { ...(await openForm(ada, slings)), ...itemEntry({ ...sling, count: "1" }) } });
  expect(fewer.status()).toBe(400);
  expect(await fewer.text()).toContain("2 pieces are lent");
  expect([await recordsOf(ada, Object.keys(before[0])), await recordsOf(bo, Object.keys(before[1]))]).toEqual(before);

  expect((await ada.post(`${slings}/split`, { form: { ...(await openSplitForm(ada, slings)), pieces: "4" } })).status()).toBe(200);
  expect(await (await ada.get(slings)).text()).toContain("<dd>2, 0 on hand and 2 lent</dd>");
});

test("months later the club still lists its sack under Dia, who sees it only as borrowed", async ({ page, app, ada, bo, cy, dia, request }) => {
  const club = await addSpace(app, "association", "Example Club", ada);
  await giveAccess(ada, club, cy);
  await signIn(page, "Ada");
  await addItem(page, "Example sack", { association: club, weight: "900" });
  const sack = new URL(page.url()).pathname;
  await page.getByRole("link", { name: "Lend" }).click();
  await page.getByLabel("Personal code").fill(await personalCode(dia));
  await page.getByRole("button", { name: "Lend" }).click();
  await expect(fact(page, "Last recorded holder")).toHaveText("Dia");
  alter(app, "d1/miniflare-D1DatabaseObject", "UPDATE loans SET lent_at = unixepoch('2026-03-05 12:00')");

  await page.goto(club);
  await expect(page.getByText("900 g known, 0 weights missing")).toBeVisible();
  await page.getByRole("link", { name: "Lent gear" }).click();
  await expect(page.getByRole("heading", { level: 2 })).toHaveText(["Dia"]);
  await expect(page.getByRole("listitem")).toHaveText([/^Example sack900 g\s*Lent since 5 March 2026$/]);
  expect(await (await cy.get(`${club}/lent`)).text()).toMatch(/Dia.*Example sack/s);
  expect(await (await ada.get("/borrowed")).text()).toContain("You have not borrowed anything");

  expect(await (await dia.get("/")).text()).toContain("No items yet");
  const [borrowed] = (await (await dia.get("/borrowed")).text()).match(/\/loans\/[\da-f-]+/)!;
  expect(await (await dia.get(borrowed)).text()).toMatch(/Owner<\/dt><dd>Example Club<.*holder<\/dt><dd>Dia<.*2026-03-05/s);
  for (const path of [club, `${club}/lent`, sack]) expect((await dia.get(path)).status()).toBe(404);

  const before = [await recordsOf(ada, [`${club}/lent`, sack]), await recordsOf(dia, ["/borrowed", borrowed])];
  const form = { ...(await openForm(dia, borrowed)), person: await personalCode(bo), name: "", pieces: "1", id: crypto.randomUUID() };
  const changes = [`${borrowed}/return`, `${borrowed}/handover`, `${sack}${borrowed}/return`, `${sack}/lend`];
  const signedOut = { headers: { origin: app.url, cookie: "__Host-session=guess" } };
  for (const [person, options, status] of [[bo, {}, 404], [request, signedOut, 401]] as const) {
    for (const refusal of [
      ...(await Promise.all([`${club}/lent`, borrowed, `${borrowed}/photo`, `${sack}/lend`].map((path) => person.get(path, options)))),
      ...(await Promise.all(changes.map((path) => person.post(path, { ...options, form })))),
    ]) {
      expect(refusal.status(), refusal.url()).toBe(status);
      expect(await refusal.text()).not.toMatch(/Example|Dia|Ada/);
    }
  }
  for (const path of ["/lent", "/borrowed"]) expect((await request.get(path, signedOut)).status()).toBe(401);
  for (const path of [`${sack}/lend`, `${sack}${borrowed}/return`]) expect((await cy.post(path, { form })).status()).toBe(403);
  expect(await (await cy.get(sack)).text()).not.toMatch(/Record return|\/lend"/);
  expect([await recordsOf(ada, Object.keys(before[0])), await recordsOf(dia, Object.keys(before[1]))]).toEqual(before);
});

test("Dia, who never had access to the club, hands its sack to Bo, who sees nothing else of the club", async ({ app, ada, bo, dia }) => {
  const club = await addSpace(app, "association", "Example Club", ada);
  const sack = await addItemDirectly(ada, { name: "Example sack" }, undefined, club);
  const loan = await lendDirectly(ada, sack, { person: await personalCode(dia) });
  // There is no access to take from Dia, so this does not make Dia a former member.
  await ada.post(`${club}/access/revoke`, { form: { person: await personalCode(dia) } });

  const handover = { ...(await openForm(dia, loan)), person: await personalCode(bo), name: "" };
  expect((await dia.post(`${loan}/handover`, { form: handover })).status()).toBe(200);

  expect(await (await ada.get(sack)).text()).toContain("<dt>Last recorded holder</dt><dd>Bo</dd>");
  expect((await dia.get(loan)).status()).toBe(404);
  expect(await (await bo.get(loan)).text()).toMatch(/Owner<\/dt><dd>Example Club<.*holder<\/dt><dd>Bo</s);
  for (const path of [club, `${club}/lent`, sack]) expect((await bo.get(path)).status(), path).toBe(404);
});

test("after losing access to the club, Cy can still see and return its rope, and do nothing else with it", async ({ page, app, ada, cy, dia }) => {
  const club = await addSpace(app, "association", "Example Club", dia);
  await giveAccess(dia, club, cy);
  const rope = await addItemDirectly(dia, { name: "Example rope", count: "3", location: "Example shed" }, redPhoto, club);
  const helmet = await addItemDirectly(dia, { name: "Example helmet" }, undefined, club);
  const kit = await addKitDirectly(dia, "Example kit", [rope], club);
  const note = await addNoteDirectly(dia, "Example drill", club);
  const loan = await lendDirectly(dia, rope, { person: await personalCode(cy) });
  await signIn(page, "Cy");
  await page.goto(loan);
  await expect(page.getByRole("button", { name: "Hand over" })).toBeVisible();
  const memberForm = { ...(await openForm(cy, loan)), person: await personalCode(ada), name: "" };

  expect((await dia.post(`${club}/access/revoke`, { form: { person: await personalCode(cy) } })).status()).toBe(200);

  await page.reload();
  await expect(fact(page, "Owner")).toHaveText("Example Club");
  await expect(fact(page, "Count")).toHaveText("1");
  await expectColour(page.getByRole("img", { name: "Photo of Example rope" }), "red");
  await expect(page.getByRole("button", { name: "Hand over" })).toHaveCount(0);
  await expect(page.locator("body")).not.toContainText("Example shed");
  const before = [await recordsOf(dia, [club, `${club}/lent`, rope, helmet, kit, note]), await recordsOf(cy, [loan])];
  const paths = [club, `${club}/lent`, `${club}/kits`, `${club}/notes`, rope, `${rope}/photo`, helmet, kit, note];
  for (const path of paths) expect((await cy.get(path)).status(), path).toBe(404);
  const change = { ...memberForm, name: "Taken", condition: "broken", pieces: "1", id: crypto.randomUUID() };
  for (const path of [rope, `${rope}/condition`, `${rope}/sighting`, `${rope}/split`, `${rope}/lend`, `${rope}${loan}/return`, kit, note]) {
    expect((await cy.post(path, { form: change })).status(), path).toBe(404);
  }
  const handover = await cy.post(`${loan}/handover`, { form: memberForm });
  expect(handover.status()).toBe(403);
  expect(await handover.text()).toContain("You no longer have access to Example Club, so you can only return its gear.");
  expect([await recordsOf(dia, Object.keys(before[0])), await recordsOf(cy, [loan])]).toEqual(before);
  await giveAccess(dia, club, cy);
  expect(await (await cy.get(loan)).text()).toContain("Hand over");
  await dia.post(`${club}/access/revoke`, { form: { person: await personalCode(cy) } });

  await page.getByRole("button", { name: "Record its return" }).click();
  await expect(page.getByText("You have not borrowed anything")).toBeVisible();
  for (const path of [loan, `${loan}/photo`]) expect((await cy.get(path)).status()).toBe(404);
  await page.goBack();
  await expect(page.getByRole("heading", { name: "Not found" })).toBeVisible();
  expect(await (await dia.get(rope)).text()).toMatch(/holder<\/dt><dd>Unknown<.*Count<\/dt><dd>3</s);
});
