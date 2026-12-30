import {
  expect,
  expectColour,
  fact,
  openForm,
  permitTaking,
  personalCode,
  recordsOf,
  signIn,
  stockStash,
  test,
  withdrawDirectly,
} from "./support/test.ts";

test("Cy takes the suggested canister from Ada's oldest full batch, and the rest shows about 560 g with the tea apart", async ({
  page,
  app,
  ada,
  bo,
  cy,
  dia,
}) => {
  const { stash, canisters, older, newer, bos } = await stockStash(app, { ada, bo, cy, dia });
  await permitTaking(app, older, cy);
  const before = await recordsOf(bo, [bos]);

  await signIn(page, "Cy");
  await page.goto(stash);
  await expect(page.getByRole("listitem")).toHaveText([
    /Example canister.*Partly used, about 100 g \(estimate\) · Owner: Bo · Available.*1 February 2026/,
    /Example canister.*2 pieces · Good · Full, 230 g each, 460 g together · Owner: Ada · Available.*5 March 2026/,
    /Example canister.*Good · Full, 230 g · Owner: Ada · Available.*10 June 2026/,
    /Example tea.*Spoiled · Full, unknown amount · Owner: Bo · Unavailable.*15 January 2026/,
  ]);
  await expect(fact(page, "Example canister")).toHaveText("3 full and 1 partly used, about 790 g (estimate)");
  await expect(fact(page, "Example tea")).toHaveText("None usable");

  await page.getByLabel("What you need").selectOption("Example canister");
  await page.getByLabel("Full or partly used").selectOption("Full");
  await page.getByRole("button", { name: "Suggest the oldest" }).click();
  const suggestion = page.getByRole("status");
  await expect(suggestion).toContainText("Owner: Ada");
  await expect(suggestion).toContainText("Deposited 5 March 2026");
  await suggestion.getByRole("link").click();
  await expect(page).toHaveURL(older);
  await expectColour(page.getByRole("img", { name: "Photo of Example canister" }), "red");
  await page.getByRole("button", { name: "I have taken it" }).click();
  await expect(page.getByRole("listitem")).toHaveText([/Example canister.*Full, 230 g · Owner: Ada/]);

  await page.goto(stash);
  await expect(fact(page, "Example canister")).toHaveText("2 full and 1 partly used, about 560 g (estimate)");
  await expect(fact(page, "Example tea")).toHaveText("None usable");
  await expect(page.getByRole("listitem")).toHaveCount(4);
  await expect(page.getByRole("listitem").last()).toContainText("Example tea");
  expect(await (await cy.get(newer)).text()).toContain("<dt>Count</dt><dd>1</dd>");
  expect(await (await ada.get(canisters)).text()).toMatch(/Owner<\/dt><dd>Ada<.*holder<\/dt><dd>Ada until stored: 2, Cy: 1|Owner<\/dt><dd>Ada<.*Cy: 1/s);
  expect(await recordsOf(bo, [bos])).toEqual(before);
});

test("without a permission for that owner's stock nobody in the stash takes it, whatever the request claims", async ({ page, app, ada, bo, cy, dia }) => {
  const { stash, canisters, older, newer, bos, tea } = await stockStash(app, { ada, bo, cy, dia });
  await permitTaking(app, bos, cy);
  await permitTaking(app, older, bo);
  const before = [await recordsOf(dia, [stash, older, newer, bos, tea]), await recordsOf(ada, [canisters, "/lent"]), await recordsOf(cy, ["/borrowed"])];

  await signIn(page, "Cy");
  await page.goto(older);
  await expect(page.getByText("Zaino has no permission for you to take these supplies of Ada.")).toBeVisible();
  await expect(page.getByRole("button", { name: "I have taken it" })).toHaveCount(0);
  const claims = { permission: "yes", permitted: "1", canTake: "1", taker_id: await personalCode(ada), owner: await personalCode(cy), fill: "" };
  for (const [person, deposit] of [[cy, older], [cy, newer], [cy, tea], [dia, older], [dia, bos]] as const) {
    const refusal = await person.post(`${deposit}/withdraw`, { form: { ...(await openForm(person, deposit)), ...claims, id: crypto.randomUUID(), pieces: "1" } });
    expect(refusal.status(), deposit).toBe(403);
    expect(await refusal.text()).toContain("Nothing was changed.");
  }
  expect([await recordsOf(dia, Object.keys(before[0])), await recordsOf(ada, [canisters, "/lent"]), await recordsOf(cy, ["/borrowed"])]).toEqual(before);

  await withdrawDirectly(cy, bos);
  expect(await (await cy.get("/borrowed")).text()).toContain("Partly used, about 100 g (estimate) · Owner: Bo");
});

test("from a mixed stash Ada retrieves one of her canisters and holds it, and Bo's batch stays the same", async ({ page, app, ada, bo, cy, dia }) => {
  const { stash, older, bos } = await stockStash(app, { ada, bo, cy, dia });
  const before = await recordsOf(bo, [bos]);
  await signIn(page, "Ada");
  await page.getByRole("link", { name: "Gear in stashes" }).click();
  await expect(page.getByRole("listitem")).toHaveText([/Full, 230 g each.*5 March 2026/, /Full, 230 g .*10 June 2026/]);
  await page.getByRole("link", { name: "2 pieces" }).click();
  await expect(page).toHaveURL(older);
  await page.getByRole("button", { name: "I have taken it" }).click();
  await expect(fact(page, "Last recorded holder")).toHaveText("Ada: 1, Unknown: 2");
  await expect(fact(page, "Count")).toHaveText("3, 1 on hand and 2 stored");
  expect(await (await dia.get(stash)).text()).toContain("<dd>2 full and 1 partly used, about 560 g (estimate)</dd>");
  expect((await ada.get(bos)).status()).toBe(404);
  expect(await recordsOf(bo, [bos])).toEqual(before);
});

test("Cy records what is left in one of Ada's canisters, which becomes a batch of its own and marks the total only while it is a guess", async ({
  page,
  app,
  ada,
  bo,
  cy,
  dia,
}) => {
  const { stash, canisters, older, newer, bos } = await stockStash(app, { ada, bo, cy, dia });
  await withdrawDirectly(bo, bos);
  const total = async () => (await (await dia.get(stash)).text()).match(/<dt>Example canister<\/dt><dd>(.*?)</)![1];
  expect(await total()).toBe("3 full, 690 g");

  await signIn(page, "Cy");
  await page.goto(older);
  const form = page.locator("form", { has: page.getByRole("button", { name: "Save what is left" }) });
  await expect(form.getByLabel("How many of the 2 this is about")).toHaveValue("1");
  await form.getByLabel("Full or partly used").selectOption("Partly used");
  await form.getByLabel("Grams left in one piece").fill("150");
  await form.getByLabel("This amount is an estimate").check();
  await form.getByRole("button", { name: "Save what is left" }).click();
  await expect(fact(page, "Amount left")).toHaveText("Partly used, about 150 g (estimate)");
  await expect(fact(page, "Deposited")).toHaveText("5 March 2026");
  await expect(fact(page, "Count")).toHaveText("1");
  const partial = new URL(page.url()).pathname;
  expect(partial).not.toBe(older);
  expect(await total()).toBe("2 full and 1 partly used, about 610 g (estimate)");
  expect(await (await cy.get(older)).text()).toMatch(/Amount left<\/dt><dd>Full, 230 g<.*Count<\/dt><dd>1</s);

  await expect(form.getByLabel("This amount is an estimate")).toBeChecked();
  await form.getByLabel("Grams left in one piece").fill("140");
  await form.getByLabel("This amount is an estimate").uncheck();
  await form.getByRole("button", { name: "Save what is left" }).click();
  await expect(fact(page, "Amount left")).toHaveText("Partly used, 140 g");
  await expect(page).toHaveURL(partial);
  expect(await total()).toBe("2 full and 1 partly used, 600 g");
  expect((await (await ada.get("/stored")).text()).match(/<li>/g)).toHaveLength(3);
  expect(await (await ada.get(canisters)).text()).toContain("<dt>Count</dt><dd>2, 0 on hand and 2 stored</dd>");

  const before = await recordsOf(cy, [stash, older, newer, partial]);
  const opened: Record<string, string> = { ...(await openForm(cy, newer)), pieces: "1", fill: "partial", amount: "90" };
  for (const [mistake, status] of [
    [{ pieces: "2" }, 409],
    [{ pieces: "0" }, 400],
    [{ seen: "older" }, 409],
    [{ amount: "0" }, 400],
    [{ fill: "", amount: "" }, 400],
  ] as const) {
    const refusal = await cy.post(`${newer}/amount`, { form: { ...opened, ...mistake } });
    expect(refusal.status(), JSON.stringify(mistake)).toBe(status);
  }
  expect(await recordsOf(cy, Object.keys(before))).toEqual(before);
  const twice = [await cy.post(`${newer}/amount`, { form: opened }), await cy.post(`${newer}/amount`, { form: opened })];
  expect(twice.map((answer) => [answer.status(), new URL(answer.url()).pathname])).toEqual(Array(2).fill([200, `/deposits/${opened.change}`]));
});
