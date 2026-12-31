import type { APIRequestContext, Page } from "@playwright/test";
import { clientOf, refusal, use } from "./support/agent.ts";
import type { App } from "./support/app.ts";
import {
  addItemDirectly,
  addSpace,
  depositDirectly,
  expect,
  fact,
  giveAccess,
  hiddenFields,
  idOf,
  itemEntry,
  lendDirectly,
  openForm,
  openSplitForm,
  permitDirectly,
  personalCode,
  recordsOf,
  signIn,
  test,
  upload,
  withdrawDirectly,
  type People,
} from "./support/test.ts";

/** Ada's slings, all on hand. She has those that she took back from Dia's stash, and nobody said who has the others. */
async function retrievedSlings(app: App, { ada, dia }: Pick<People, "ada" | "dia">, { count = "4", held = "1" } = {}) {
  const stash = await addSpace(app, "stash", "Example Stash", dia);
  const entry = { name: "Example sling", count, weight: "60", condition: "good", location: "Example shed" };
  const slings = await addItemDirectly(ada, entry);
  await permitDirectly(ada, slings, dia);
  await withdrawDirectly(ada, await depositDirectly(dia, stash, "Example sling", held), held);
  return { stash, slings };
}

const holder = (page: Page) => fact(page, "Last recorded holder");

test("changing the name or weight keeps which slings Ada has, and only she can claim the others", async ({ page, app, ada, dia }) => {
  const { slings } = await retrievedSlings(app, { ada, dia });
  await signIn(page, "Ada");
  await page.goto(slings);
  await expect(holder(page)).toHaveText("Ada: 1, Unknown: 3");
  await page.getByLabel("Name").fill("Example long sling");
  await page.getByLabel("Weight in grams").fill("70");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(fact(page, "Weight")).toHaveText("70 g each, 280 g together");
  await expect(holder(page)).toHaveText("Ada: 1, Unknown: 3");

  const agent = await clientOf(app, ada);
  const item = idOf(slings);
  const { version } = await use(agent, "read_item", { item });
  const renamed = await use(agent, "update_item", { item, version, name: "Example sling", weightGrams: 60 });
  expect(renamed).toMatchObject({ name: "Example sling", weightGrams: 60, holder: "Ada: 1, Unknown: 3", heldCount: 1, onHand: 4, usable: 1 });

  await page.reload();
  await page.getByLabel("Who has it").selectOption("I have all of them");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(holder(page)).toHaveText("Ada");
  await expect(fact(page, "Availability")).toHaveText("Available");
  const claimed = await use(agent, "read_item", { item });
  expect(claimed).toMatchObject({ holder: "Ada", heldCount: 4, usable: 4 });

  const unknown = await use(agent, "update_item", { item, version: claimed.version, heldByOwner: false });
  expect(unknown).toMatchObject({ holder: null, heldCount: 0, usable: 0 });
  expect(await use(agent, "update_item", { item, version: unknown.version, heldByOwner: true })).toMatchObject({ holder: "Ada", heldCount: 4 });
});

test("a refused edit keeps Unknown as the holder that Ada chose, and saving it then leaves no sling with her", async ({ page, app, ada, dia }) => {
  const { slings } = await retrievedSlings(app, { ada, dia });
  const agent = await clientOf(app, ada);
  const read = () => use(agent, "read_item", { item: idOf(slings) });
  const before = await read();
  expect(before).toMatchObject({ holder: "Ada: 1, Unknown: 3", heldCount: 1, onHand: 4, usable: 1 });
  await signIn(page, "Ada");
  await page.goto(slings);
  const [who, grams] = [page.getByLabel("Who has it"), page.getByLabel("Grams left in one piece").last()];
  await expect(who.getByRole("option", { selected: true })).toHaveText("I have 1, the others are unknown");
  await who.selectOption("Unknown");
  await grams.fill("100");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("alert")).toHaveText("Say whether the supply is full or partly used.");
  // The page also has the form to split pieces off, which has a field of the same name.
  await page.getByRole("link", { name: "Correct it under Edit item" }).click();
  await expect(page.getByRole("heading", { name: "Edit item" })).toBeInViewport();
  const edited = page.locator("form", { has: page.getByRole("button", { name: "Save changes" }) });
  await expect(edited).toHaveAccessibleDescription("Say whether the supply is full or partly used.");
  await expect(who.getByRole("option", { selected: true })).toHaveText("Unknown");
  await expect(grams).toHaveValue("100");
  expect(await read()).toEqual(before);

  await grams.fill("");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("alert")).toHaveCount(0);
  await page.goto(slings);
  await expect(holder(page)).toHaveText("Unknown");
  await expect(fact(page, "Availability")).toHaveText("Unknown");
  expect(await read()).toMatchObject({ holder: null, heldCount: 0, onHand: 4, usable: 0 });
});

test("lending or storing takes the sling that Ada has first, and she has it again when it comes back", async ({ page, app, ada, bo, cy, dia }) => {
  const { stash, slings } = await retrievedSlings(app, { ada, dia });
  const agent = await clientOf(app, ada);
  const item = idOf(slings);
  const read = () => use(agent, "read_item", { item });
  const restored = { holder: "Ada: 1, Unknown: 3", heldCount: 1, onHand: 4, loans: [], stored: [] };

  await signIn(page, "Ada");
  await page.goto(slings);
  await page.getByRole("link", { name: "Lend" }).click();
  await page.getByLabel("Or their name").fill("Fay");
  await page.getByRole("button", { name: "Lend" }).click();
  await expect(holder(page)).toHaveText("Unknown: 3, Fay: 1");
  await page.getByRole("button", { name: "Record return from Fay" }).click();
  await expect(holder(page)).toHaveText("Ada: 1, Unknown: 3");

  // Two pieces, of which Ada is known to have one. They come back from someone else than they went to.
  const loan = await lendDirectly(ada, slings, { person: await personalCode(bo) }, "2");
  expect(await read()).toMatchObject({ holder: "Unknown: 2, Bo: 2", heldCount: 0, onHand: 2 });
  await bo.post(`${loan}/handover`, { form: { ...(await openForm(bo, loan)), person: await personalCode(cy), name: "" } });
  expect((await cy.post(`${loan}/return`, { form: await openForm(cy, loan) })).status()).toBe(200);
  expect(await read()).toMatchObject(restored);

  await permitDirectly(ada, slings, dia);
  const deposit = await depositDirectly(dia, stash, "Example sling");
  expect(await read()).toMatchObject({ holder: "Unknown: 3, Ada until stored: 1", heldCount: 0, onHand: 3, usable: 1 });
  await withdrawDirectly(ada, deposit);
  expect(await read()).toMatchObject(restored);

  // Nobody knows which two of these were stored, so Ada is not said to have had both.
  await permitDirectly(ada, slings, dia);
  const two = await depositDirectly(dia, stash, "Example sling", "2");
  expect(await read()).toMatchObject({ holder: null, heldCount: 0, onHand: 2, stored: [{ count: 2, lastHolder: null }] });
  await withdrawDirectly(ada, two, "2");
  expect(await read()).toMatchObject({ holder: "Ada: 2, Unknown: 2", heldCount: 2 });
});

test("the sling that Ada has is hers again after others stored it, took it and brought it back", async ({ app, ada, bo, dia }) => {
  const { stash, slings } = await retrievedSlings(app, { ada, dia });
  await giveAccess(dia, stash, bo);
  const agent = await clientOf(app, ada);
  const read = () => use(agent, "read_item", { item: idOf(slings) });
  const restored = { holder: "Ada: 1, Unknown: 3", heldCount: 1, onHand: 4, loans: [], stored: [] };
  const giveBack = async (loan: string) => {
    expect((await bo.post(`${loan}/return`, { form: await openForm(bo, loan) })).status()).toBe(200);
  };

  await permitDirectly(ada, slings, dia);
  await giveBack(await withdrawDirectly(bo, await depositDirectly(dia, stash, "Example sling")));
  expect(await read()).toMatchObject(restored);

  // Two pieces, of which Ada is known to have one. Bo borrows them, leaves them in the stash and takes them one by one.
  await lendDirectly(ada, slings, { person: await personalCode(bo) }, "2");
  const deposit = await depositDirectly(bo, stash, "Example sling", "2");
  const [first, second] = [await withdrawDirectly(bo, deposit), await withdrawDirectly(bo, deposit)];
  await giveBack(first);
  await giveBack(second);
  expect(await read()).toMatchObject(restored);

  // Both stored slings are found worn, which makes them an item of their own.
  await permitDirectly(ada, slings, dia);
  const left = await depositDirectly(dia, stash, "Example sling", "2");
  const opened = await openForm(bo, left);
  const marked = await bo.post(`${left}/condition`, { form: { ...opened, condition: "worn" } });
  const worn = new URL(marked.url()).pathname;
  const { items } = await use(agent, "list_items", { space: await personalCode(ada) });
  const { id } = items.find(({ condition }: { condition: string }) => condition === "worn");
  const [known, unknown] = [await withdrawDirectly(bo, worn), await withdrawDirectly(bo, worn)];
  await giveBack(unknown);
  const { version } = await use(agent, "read_item", { item: id });
  await use(agent, "update_item", { item: id, version, heldByOwner: false });
  await giveBack(known);
  expect(await use(agent, "read_item", { item: id })).toMatchObject({ holder: "Ada: 1, Unknown: 1", heldCount: 1 });
  expect(await read()).toMatchObject({ holder: null, count: 2 });
});

test("a repeated or older retrieval claims no other sling, and Bo can neither take nor read them", async ({ app, ada, bo, dia }) => {
  const stash = await addSpace(app, "stash", "Example Stash", dia);
  const slings = await addItemDirectly(ada, { name: "Example sling", count: "5", condition: "good", location: "Example shed" });
  await permitDirectly(ada, slings, dia);
  const deposit = await depositDirectly(dia, stash, "Example sling", "2");
  const [first, older] = [await openForm(ada, deposit), await openForm(ada, deposit)];
  const [adas, bos] = [await clientOf(app, ada), await clientOf(app, bo)];
  const { version } = await use(adas, "read_stored", { deposit: idOf(deposit) });

  const take = (person: APIRequestContext, form: Record<string, string>) => person.post(`${deposit}/withdraw`, { form: { ...form, pieces: "1" } });
  const sent = await Promise.all([take(ada, first), take(ada, first)]);
  expect(sent.map((answer) => answer.status())).toEqual([200, 200]);
  const before = await recordsOf(ada, [slings, deposit]);
  expect(before[slings]).toContain("<dd>5, 4 on hand (1 with Ada, 3 unknown) and 1 stored</dd>");

  expect((await take(ada, first)).status()).toBe(200);
  expect((await take(ada, older)).status()).toBe(409);
  expect(await refusal(adas, "withdraw", { deposit: idOf(deposit), version, pieces: 1 })).toContain("Nothing was taken");
  const { id, seen } = await openForm(ada, deposit);
  expect((await take(bo, { id, seen })).status()).toBe(404);
  for (const path of [slings, deposit]) expect((await bo.get(path)).status(), path).toBe(404);
  const nothing = "There is nothing here that you can see.";
  expect(await refusal(bos, "withdraw", { deposit: idOf(deposit), version: seen, pieces: 1 })).toBe(nothing);
  expect(await refusal(bos, "read_stored", { deposit: idOf(deposit) })).toBe(nothing);
  expect(await refusal(bos, "read_item", { item: idOf(slings) })).toBe(nothing);
  expect(await refusal(bos, "list_items", { space: await personalCode(ada) })).toBe(nothing);
  expect(await recordsOf(ada, Object.keys(before))).toEqual(before);
});

test("splitting slings changes neither how many Ada has nor how many are unknown, also for those in the stash", async ({ app, ada, cy, dia }) => {
  const { stash, slings } = await retrievedSlings(app, { ada, dia }, { count: "6" });
  await giveAccess(dia, stash, cy);
  await permitDirectly(ada, slings, dia);
  // One that Ada has and one unknown go there, and she takes one back.
  const deposit = await depositDirectly(dia, stash, "Example sling", "2");
  await withdrawDirectly(ada, deposit);
  const agent = await clientOf(app, ada);
  const space = await personalCode(ada);
  const parts = async () => {
    const { items } = await use(agent, "list_items", { space });
    const sum = (count: (item: { heldCount: number; onHand: number; count: number }) => number) => items.map(count).reduce((one: number, other: number) => one + other);
    return { items: items.length, all: sum(({ count }) => count), held: sum(({ heldCount }) => heldCount), unknown: sum(({ onHand, heldCount }) => onHand - heldCount) };
  };
  expect(await parts()).toEqual({ items: 1, all: 6, held: 1, unknown: 4 });

  const split = { ...(await openSplitForm(ada, slings)), pieces: "2" };
  expect((await ada.post(`${slings}/split`, { form: split })).status()).toBe(200);
  expect(await parts()).toEqual({ items: 2, all: 6, held: 1, unknown: 4 });
  const { version } = await use(agent, "read_item", { item: idOf(slings) });
  await use(agent, "split_item", { item: idOf(slings), version, pieces: 1, condition: "broken" });
  expect(await parts()).toEqual({ items: 3, all: 6, held: 1, unknown: 4 });

  const worn = await cy.post(`${deposit}/condition`, { form: { ...(await openForm(cy, deposit)), condition: "worn" } });
  expect(worn.status()).toBe(200);
  expect(await parts()).toEqual({ items: 4, all: 6, held: 1, unknown: 4 });
});

/** The ways in which Ada can change the count of an item and say nothing about who has it. */
async function waysToCount(page: Page, ada: APIRequestContext, agent: Awaited<ReturnType<typeof clientOf>>) {
  await signIn(page, "Ada");
  const ways: Record<string, (item: string, count: number) => Promise<void>> = {
    phone: async (item, count) => {
      await page.goto(item);
      await page.getByLabel("How many identical").fill(count.toString());
      await page.getByRole("button", { name: "Save changes" }).click();
      await expect(fact(page, "Count")).toHaveText(new RegExp(`^${count}`));
    },
    agent: async (item, count) => {
      const { version } = await use(agent, "read_item", { item: idOf(item) });
      await use(agent, "update_item", { item: idOf(item), version, count });
    },
    import: async (item, count) => {
      const { name } = await use(agent, "read_item", { item: idOf(item) });
      const preview = await upload(ada, "", `name,count\n${name},${count}\n`);
      const form = { ...hiddenFields(await preview.text()), "replace[]": "2 count" };
      expect((await ada.post(new URL(preview.url()).pathname, { form })).status()).toBe(200);
    },
  };
  return Object.entries(ways);
}

test("a higher count while every stove is away keeps whether Ada had them, on the phone, for the agent and by an import", async ({ page, app, ada, bo, dia }) => {
  const agent = await clientOf(app, ada);
  const stash = await addSpace(app, "stash", "Example Stash", dia);
  await giveAccess(dia, stash, bo);
  for (const [way, raiseTo] of await waysToCount(page, ada, agent)) {
    const entry = { condition: "good", location: "Example shed" };
    const known = await addItemDirectly(ada, { ...entry, name: `Example ${way} stove`, holder: "owner" });
    const unknown = await addItemDirectly(ada, { ...entry, name: `Example ${way} pot` });
    const loan = await lendDirectly(ada, known, { name: "Fay" });
    await lendDirectly(ada, unknown, { name: "Fay" });
    await raiseTo(known, 2);
    await raiseTo(unknown, 2);
    const raised = await use(agent, "read_item", { item: idOf(known) });
    expect(raised, way).toMatchObject({ holder: "Ada: 1, Fay: 1", heldCount: 1, usable: 1, availability: "Available" });
    expect(await use(agent, "read_item", { item: idOf(unknown) }), way).toMatchObject({ holder: "Unknown: 1, Fay: 1", heldCount: 0 });
    await use(agent, "return_loan", { loan: idOf(loan), version: raised.loans[0].version });

    // Bo borrows both and leaves them in the stash.
    await lendDirectly(ada, known, { person: await personalCode(bo) }, "2");
    await depositDirectly(bo, stash, `Example ${way} stove`, "2");
    await raiseTo(known, 3);
    expect(await use(agent, "read_item", { item: idOf(known) }), way).toMatchObject({ holder: "Ada: 1, Bo until stored: 2", heldCount: 1 });
  }
});

test("who has the pieces on hand can be said only while there are some, on the phone and for the agent", async ({ page, app, ada }) => {
  const agent = await clientOf(app, ada);
  const entry = { name: "Example stove", condition: "good", location: "Example shed", holder: "owner" };
  const stove = await addItemDirectly(ada, entry);
  const item = idOf(stove);
  const before = await openForm(ada, stove);
  await lendDirectly(ada, stove, { name: "Fay" });
  const lent = await use(agent, "read_item", { item });
  // A form from before the loan is outdated, whatever it says about the holder.
  const outdated = { ...before, ...itemEntry({ ...entry, holder: "" }) };
  expect((await ada.post(stove, { form: outdated })).status()).toBe(409);

  await signIn(page, "Ada");
  await page.goto(stove);
  await expect(page.getByLabel("Who has")).toHaveCount(0);
  const refused = "None of the pieces is on hand, so nobody can be said to have them. Nothing was changed.";
  for (const heldByOwner of [true, false]) {
    expect(await refusal(agent, "update_item", { item, version: lent.version, heldByOwner })).toBe(refused);
  }
  for (const holder of ["owner", ""]) {
    const answer = await ada.post(stove, { form: { ...(await openForm(ada, stove)), ...itemEntry({ ...entry, holder }) } });
    expect(answer.status()).toBe(400);
    expect(await answer.text()).toContain(refused);
  }
  expect(await use(agent, "read_item", { item })).toEqual(lent);

  // The same change can say who has the piece that it adds.
  const raised = await use(agent, "update_item", { item, version: lent.version, count: 2, heldByOwner: false });
  expect(raised).toMatchObject({ holder: "Unknown: 1, Fay: 1", heldCount: 0, onHand: 1 });
  await page.goto(stove);
  await page.getByLabel("Who has").selectOption("I have it");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(holder(page)).toHaveText("Ada: 1, Fay: 1");
});

test("a lower count never leaves Ada with more slings than are on hand, on the phone, for the agent or by an import", async ({ page, app, ada, dia }) => {
  const agent = await clientOf(app, ada);
  for (const [way, lowerTo] of await waysToCount(page, ada, agent)) {
    const { slings } = await retrievedSlings(app, { ada, dia }, { count: "6", held: "3" });
    const item = idOf(slings);
    const { version } = await use(agent, "read_item", { item });
    await use(agent, "update_item", { item, version, name: `Example ${way} sling` });
    const loan = await lendDirectly(ada, slings, { name: "Fay" });
    const read = () => use(agent, "read_item", { item });
    expect(await read(), way).toMatchObject({ heldCount: 2, onHand: 5 });

    await lowerTo(slings, 4);
    expect(await read(), way).toMatchObject({ count: 4, heldCount: 2, onHand: 3 });
    await lowerTo(slings, 2);
    const lowered = await read();
    expect(lowered, way).toMatchObject({ count: 2, heldCount: 1, onHand: 1, holder: "Ada: 1, Fay: 1" });
    await use(agent, "return_loan", { loan: idOf(loan), version: lowered.loans[0].version });
    expect(await read(), way).toMatchObject({ count: 2, heldCount: 2, onHand: 2, holder: "Ada" });
  }
});
