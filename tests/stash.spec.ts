import { alter } from "./support/app.ts";
import {
  addItemDirectly,
  addSpace,
  depositDirectly,
  depositForm,
  expect,
  expectColour,
  fact,
  giveAccess,
  idOf,
  itemEntry,
  lendDirectly,
  openForm,
  permitDirectly,
  personalCode,
  recordsOf,
  redPhoto,
  signIn,
  test,
} from "./support/test.ts";

test("Dia records that Bo left the club's rope, which keeps its owner, ends his loan and makes nobody its holder", async ({
  page,
  app,
  ada,
  bo,
  cy,
  dia,
}) => {
  const club = await addSpace(app, "association", "Example Club", ada);
  await giveAccess(ada, club, cy);
  const stash = await addSpace(app, "stash", "Example Stash", dia);
  const rope = await addItemDirectly(ada, { name: "Example rope", condition: "good" }, redPhoto, club);
  const helmet = await addItemDirectly(ada, { name: "Example helmet" }, undefined, club);
  const loan = await lendDirectly(ada, rope, { person: await personalCode(bo) });
  expect(await (await dia.get(`${stash}/deposits/new`)).text()).not.toContain("Example rope");

  await signIn(page, "Bo");
  await page.goto(loan);
  await page.getByRole("link", { name: "Let someone record that you left it in a stash" }).click();
  await page.getByLabel("Personal code").fill(await personalCode(dia));
  await page.getByRole("button", { name: "Allow it" }).click();
  await expect(page.getByRole("listitem")).toContainText("Dia");
  await page.getByRole("link", { name: "Inventory" }).click();
  await page.getByRole("button", { name: "Sign out" }).click();

  await signIn(page, "Dia");
  await page.goto(stash);
  await page.getByRole("link", { name: "Record a deposit" }).click();
  await page.getByRole("link", { name: "Example rope" }).click();
  await expect(fact(page, "Left by")).toHaveText("Bo");
  await page.getByLabel("Day").fill("2026-03-05");
  await page.getByRole("button", { name: "Record the deposit" }).click();

  await page.goto(stash);
  await page.getByRole("link", { name: "Example rope" }).click();
  for (const [name, value] of [
    ["Owner", "Example Club"],
    ["Left by", "Bo"],
    ["Recorded by", "Dia"],
    ["Deposited", "5 March 2026"],
    ["Location", "Example Stash"],
    ["Last recorded holder", "Bo"],
    ["Responsible now", "Nobody while it is stored"],
    ["Availability", "Available"],
  ] as const) {
    await expect(fact(page, name), name).toHaveText(value);
  }
  for (const person of [bo, dia]) expect(await (await person.get("/borrowed")).text()).toContain("You have not borrowed anything");
  expect((await bo.get(loan)).status()).toBe(404);
  for (const path of [club, rope, `${rope}/photo`, helmet, `${club}/lent`]) expect((await dia.get(path)).status(), path).toBe(404);

  // Cy is a member of the club without a role in the stash.
  expect(await (await cy.get(club)).text()).toMatch(/Example rope<small>[^<]*At Example Stash/);
  const clubs = await (await cy.get(rope)).text();
  expect(clubs).toMatch(/holder<\/dt><dd>Bo until stored<.*Location<\/dt><dd>Example Stash<.*Count<\/dt><dd>1, 0 on hand and 1 stored</s);
  expect(await (await cy.get(`${club}/stored`)).text()).toMatch(/Example rope.*Example Stash.*5 March 2026/s);
  expect(await (await cy.get(`${club}/lent`)).text()).toContain("Nothing is lent");
});

test("a deposit, a permission and a withdrawal that fail are logged without anything private", async ({ app, ada, dia }) => {
  const stash = await addSpace(app, "stash", "Example Stash", dia);
  const pot = await addItemDirectly(dia, { name: "Example pot", count: "2", location: "Example shed" });
  const deposit = await depositDirectly(dia, stash, "Example pot");
  const [form, permission] = [await depositForm(dia, stash, "Example pot"), `/gear/${idOf(pot)}/permission`];
  const code = await personalCode(ada);
  const entries = [
    [form, { ...(await openForm(dia, form)), pieces: "1", day: "2026-03-05" }],
    [permission, { ...(await openForm(dia, permission)), person: code, pieces: "1" }],
    [`${deposit}/withdraw`, { ...(await openForm(dia, deposit)), pieces: "1" }],
  ] as const;
  const earlier = app.log().length;
  const tables = ["deposits", "deposit_permissions", "withdrawals"];
  const triggers = tables.map((table) => `CREATE TRIGGER no_${table} BEFORE INSERT ON ${table} BEGIN SELECT RAISE(ABORT, 'full'); END;`);
  alter(app, "d1/miniflare-D1DatabaseObject", triggers.join(""));
  for (const [path, sent] of entries) {
    const failure = await dia.post(path, { form: sent });
    expect(failure.status(), path).toBe(500);
    expect(await failure.text()).not.toMatch(/Example|D1_ERROR|Dia/);
  }
  alter(app, "d1/miniflare-D1DatabaseObject", tables.map((table) => `DROP TRIGGER no_${table};`).join(""));
  await expect.poll(() => app.log().slice(earlier).match(/D1_ERROR/g)?.length).toBeGreaterThanOrEqual(3);
  expect(app.log().slice(earlier)).not.toMatch(/Example|Dia|Ada/);
  expect(app.log().slice(earlier)).not.toContain(code);
});

test("a sighting at the stash leaves the deposit date, and a broken drill stays there and in Ada's inventory", async ({ page, app, ada, cy, dia }) => {
  const stash = await addSpace(app, "stash", "Example Stash", dia);
  await giveAccess(dia, stash, cy);
  const drill = await addItemDirectly(ada, { name: "Example drill", condition: "good", holder: "owner" });
  await permitDirectly(ada, drill, cy);
  await depositDirectly(cy, stash, "Example drill");

  await signIn(page, "Cy");
  await page.goto(stash);
  const listed = page.getByRole("listitem");
  await expect(listed).toContainText("Deposited 5 March 2026");
  await expect(listed).toContainText("Last checked: No sighting confirmed");
  await expect(listed).toContainText("Owner: Ada · Available");
  await page.getByRole("link", { name: "Example drill" }).click();
  await page.getByRole("button", { name: "I have just seen it" }).click();
  await expect(fact(page, "Last checked")).toHaveText(/^\d+ \w+ 20\d\d$/);
  alter(app, "d1/miniflare-D1DatabaseObject", "UPDATE deposits SET last_checked_at = unixepoch('2026-04-07 12:00') WHERE last_checked_at NOT NULL");
  await page.getByLabel("Condition").selectOption("Broken");
  await page.getByRole("button", { name: "Save condition" }).click();
  await expect(fact(page, "Availability")).toHaveText("Unavailable");
  await expect(fact(page, "Deposited")).toHaveText("5 March 2026");
  await expect(fact(page, "Last checked")).toHaveText("7 April 2026");

  await page.goto(stash);
  await expect(listed).toContainText("Owner: Ada · Unavailable");
  await expect(listed).toContainText("Deposited 5 March 2026");
  await expect(listed).toContainText("Last checked: 7 April 2026");
  const adas = await (await ada.get(drill)).text();
  expect(adas).toMatch(/holder<\/dt><dd>Ada until stored<.*Location<\/dt><dd>Example Stash<.*Condition<\/dt><dd>Broken<.*Availability<\/dt><dd>Unavailable</s);
  expect(adas).not.toContain("No sighting confirmed");
  expect(await (await ada.get("/")).text()).toMatch(/Example drill<small>Broken · At Example Stash/);
});

test("Cy takes the rope that Bo returned to the stash, and neither Bo nor the club can undo that with an older loan", async ({
  page,
  app,
  ada,
  bo,
  cy,
  dia,
}) => {
  const club = await addSpace(app, "association", "Example Club", ada);
  const stash = await addSpace(app, "stash", "Example Stash", dia);
  await giveAccess(dia, stash, cy);
  const rope = await addItemDirectly(ada, { name: "Example rope", condition: "good" }, redPhoto, club);
  const availability = async () => (await (await ada.get(rope)).text()).match(/Availability<\/dt><dd>(.*?)</)![1];
  const loan = await lendDirectly(ada, rope, { person: await personalCode(bo) });
  const [bosForm, clubsForm] = [await openForm(bo, loan), await openForm(ada, rope)];
  expect(await availability()).toBe("Unavailable");
  await permitDirectly(bo, loan, dia);
  const deposit = await depositDirectly(dia, stash, "Example rope");
  expect(await availability()).toBe("Available");
  expect(await (await cy.get(stash)).text()).toContain("Owner: Example Club · Available");

  await signIn(page, "Cy");
  await page.goto(deposit);
  await expectColour(page.getByRole("img", { name: "Photo of Example rope" }), "red");
  await page.getByRole("button", { name: "I have taken it" }).click();
  await expect(page.getByRole("listitem")).toHaveText([/^Example rope.*Owner: Example Club/]);
  await page.goto(stash);
  await expect(page.getByText("Nothing is stored here")).toBeVisible();

  expect(await availability()).toBe("Unavailable");
  const before = await recordsOf(ada, [rope, `${club}/lent`]);
  expect(before[rope]).toMatch(/holder<\/dt><dd>Cy<.*Cy took 1 from Example Stash.*Left by Bo on .*5 March 2026.*recorded by Dia/s);
  expect(await (await bo.get("/borrowed")).text()).toContain("You have not borrowed anything");
  const change = crypto.randomUUID();
  expect((await bo.post(`${loan}/return`, { form: { ...bosForm, change } })).status()).toBe(404);
  const stale = await ada.post(`${rope}${loan}/return`, { form: { seen: "", change } });
  expect(stale.status()).toBe(409);
  expect(await stale.text()).toContain("Zaino cannot tell who is right");
  expect((await ada.post(rope, { form: { ...clubsForm, ...itemEntry({ name: "Changed" }) } })).status()).toBe(409);
  expect(await recordsOf(ada, Object.keys(before))).toEqual(before);
  expect((await cy.get(deposit)).status()).toBe(404);
});

test("dates, numbers and older pages that cannot be right leave the stash and the holders unchanged", async ({ app, ada, cy, dia }) => {
  const stash = await addSpace(app, "stash", "Example Stash", dia);
  await giveAccess(dia, stash, cy);
  const slings = await addItemDirectly(dia, { name: "Example sling", count: "5", condition: "good" });
  const path = await depositForm(dia, stash, "Example sling");
  const hidden = await openForm(dia, path);
  const opened = { ...hidden, pieces: "3", day: "2026-03-05" };
  const empty = await recordsOf(dia, [stash, slings]);
  const tomorrow = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10);
  for (const [mistake, status, problem] of [
    [{ day: tomorrow }, 400, "It cannot be in the future."],
    [{ day: "2026-02-30" }, 400, "Give the day"],
    [{ day: "" }, 400, "Give the day"],
    [{ pieces: "0" }, 400, "from 1 to 5"],
    [{ pieces: "6" }, 409, "not as many pieces can be left"],
    [{ seen: "older" }, 409, "the gear changed"],
  ] as const) {
    const refusal = await dia.post(path, { form: { ...opened, ...mistake } });
    expect(refusal.status(), JSON.stringify(mistake)).toBe(status);
    expect(await refusal.text()).toContain(problem);
  }
  expect(await recordsOf(dia, Object.keys(empty))).toEqual(empty);

  const twice = async (person: typeof dia, action: string, form: Record<string, string>) => {
    const answers = [...(await Promise.all([1, 2].map(() => person.post(action, { form })))), await person.post(action, { form })];
    expect(answers.map((answer) => answer.status()), action).toEqual([200, 200, 200]);
  };
  await twice(dia, path, opened);
  const deposit = `/deposits/${hidden.id}`;
  const older = await openForm(cy, deposit);
  await twice(cy, `${deposit}/withdraw`, { ...older, pieces: "1" });
  expect(await (await dia.get(slings)).text()).toContain("<dd>5, 2 on hand, 1 lent and 2 stored</dd>");

  const before = [await recordsOf(dia, [stash, deposit, slings]), await recordsOf(cy, ["/borrowed"])];
  const current = await openForm(cy, deposit);
  for (const [form, status] of [
    [{ ...current, pieces: "3" }, 409],
    [{ ...current, pieces: "9999" }, 409],
    [{ ...current, pieces: "0" }, 400],
    [{ ...older, id: crypto.randomUUID(), pieces: "1" }, 409],
  ] as const) {
    expect((await cy.post(`${deposit}/withdraw`, { form })).status()).toBe(status);
  }
  for (const action of ["sighting", "condition"]) {
    expect((await cy.post(`${deposit}/${action}`, { form: { ...older, condition: "broken" } })).status(), action).toBe(409);
  }
  const fewer = await dia.post(slings, { form: { ...(await openForm(dia, slings)), ...itemEntry({ name: "Example sling", count: "2" }) } });
  expect(fewer.status()).toBe(400);
  expect(await fewer.text()).toContain("3 pieces are lent or in a stash");
  const lend = { ...(await openForm(dia, `${slings}/lend`)), person: await personalCode(ada), name: "", pieces: "3" };
  expect((await dia.post(`${slings}/lend`, { form: lend })).status()).toBe(409);
  expect([await recordsOf(dia, Object.keys(before[0])), await recordsOf(cy, ["/borrowed"])]).toEqual(before);
});

test("what Cy checks and marks worn in the stash is only what is there, not the pieces that Ada has at home", async ({ app, ada, cy, dia }) => {
  const stash = await addSpace(app, "stash", "Example Stash", dia);
  await giveAccess(dia, stash, cy);
  const known = { name: "Example sling", count: "5", condition: "good", holder: "owner", location: "Example shed" };
  const slings = await addItemDirectly(ada, known, redPhoto);
  const form = { ...(await openForm(ada, `/gear/${idOf(slings)}/permission`)), person: await personalCode(cy), pieces: "2" };
  expect((await ada.post(`/gear/${idOf(slings)}/permission`, { form })).status()).toBe(200);
  const deposit = await depositDirectly(cy, stash, "Example sling", "2");
  expect(await (await ada.get(slings)).text()).toMatch(/Ada: 3, Ada until stored: 2<.*Example shed: 3, Example Stash: 2</s);

  await cy.post(`${deposit}/sighting`, { form: await openForm(cy, deposit) });
  expect(await (await cy.get(deposit)).text()).not.toContain("No sighting confirmed");
  expect(await (await ada.get(slings)).text()).toContain("No sighting confirmed");
  await ada.post(`${slings}/sighting`, { form: await openForm(ada, slings) });
  alter(app, "d1/miniflare-D1DatabaseObject", "UPDATE items SET last_checked_at = unixepoch('2026-04-07 12:00') WHERE last_checked_at NOT NULL");
  expect(await (await cy.get(deposit)).text()).not.toContain("2026-04-07");
  alter(app, "d1/miniflare-D1DatabaseObject", "UPDATE deposits SET last_checked_at = unixepoch('2026-03-20 12:00') WHERE last_checked_at NOT NULL");

  const change = { ...(await openForm(cy, deposit)), condition: "worn" };
  const answers = [await cy.post(`${deposit}/condition`, { form: change }), await cy.post(`${deposit}/condition`, { form: change })];
  expect(answers.map((answer) => answer.status())).toEqual([200, 200]);
  const worn = new URL(answers[0].url()).pathname;
  expect(new URL(answers[1].url()).pathname).toBe(worn);

  const stored = await (await cy.get(worn)).text();
  expect(stored).toMatch(/Left by<\/dt><dd>Ada<.*Recorded by<\/dt><dd>Cy<.*5 March 2026.*Condition<\/dt><dd>Worn<.*Count<\/dt><dd>2</s);
  const checked = /Last checked<\/dt><dd><time datetime="2026-03-20/;
  expect(stored).toMatch(checked);
  expect(await (await ada.get(worn.replace("deposits", "items"))).text()).toMatch(checked);
  expect(await (await cy.get(`${worn}/photo`)).body()).toEqual(redPhoto.buffer);
  expect((await (await cy.get(stash)).text()).match(/<li>/g)).toHaveLength(1);
  const home = await (await ada.get(slings)).text();
  expect(home).toMatch(/holder<\/dt><dd>Ada<.*Location<\/dt><dd>Example shed<.*Condition<\/dt><dd>Good<.*Count<\/dt><dd>3</s);
  expect((await (await ada.get("/")).text()).match(/<li>/g)).toHaveLength(2);
});
