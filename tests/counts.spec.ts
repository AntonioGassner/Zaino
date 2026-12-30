import type { APIRequestContext } from "@playwright/test";
import {
  addItem,
  addItemDirectly,
  bluePhoto,
  choosePhoto,
  expect,
  fact,
  hiddenFields,
  itemEntry,
  openForm,
  redPhoto,
  signIn,
  test,
} from "./support/test.ts";

test("Ada records six identical carabiners as one item with a count of six", async ({ page }) => {
  await signIn(page, "Ada");
  await addItem(page, "Example carabiner", { count: "6", weight: "50" });
  await expect(fact(page, "Count")).toHaveText("6");
  await expect(fact(page, "Weight")).toHaveText("50 g each, 300 g together");

  await page.getByRole("link", { name: "Inventory" }).click();

  await expect(page.getByText("300 g known, 0 weights missing")).toBeVisible();
  await expect(page.getByRole("listitem")).toHaveText(["Example carabiner6 pieces300 g"]);
});

test("the total counts every piece's weight and every missing one", async ({ ada }) => {
  const lamp = await addItemDirectly(ada, { name: "Example lamp" });
  await addItemDirectly(ada, { name: "Example sling", count: "2", weight: "50" });

  expect(await (await ada.get("/")).text()).toContain("100 g known, 1 weight missing");
  expect(await (await ada.get(lamp)).text()).toContain("Unknown weight");

  await addItemDirectly(ada, { name: "Example peg", count: "3" });
  expect(await (await ada.get("/")).text()).toContain("100 g known, 4 weights missing");
});

test("marking one of two good 60 m ropes worn beside a 40 m rope leaves three entries of one each", async ({ page }) => {
  await signIn(page, "Ada");
  const items = page.getByRole("listitem");
  const rope = { count: "2", weight: "3600", distinction: "60 m", condition: "Good", photo: redPhoto };
  await addItem(page, "Example rope", { distinction: "40 m", condition: "Good", weight: "2400" });
  await addItem(page, "Example rope", rope);
  const pair = page.url();
  await page.getByRole("link", { name: "Inventory" }).click();
  await expect(items).toHaveCount(2);
  await expect(items.filter({ hasText: "Example rope2 pieces · 60 m · Good7200 g" })).toHaveCount(1);
  await expect(page.getByText("9600 g known, 0 weights missing")).toBeVisible();

  await page.goto(pair);
  await page.getByRole("button", { name: "I have just seen it" }).click();
  await page.getByLabel("How many to split off").fill("1");
  await page.locator("form", { hasText: "How many to split off" }).getByLabel("Condition").selectOption("Worn");
  await page.getByRole("button", { name: "Split off" }).click();
  await expect(fact(page, "Condition")).toHaveText("Worn");
  await expect(fact(page, "Count")).toHaveText("1");
  await expect(fact(page, "Last checked")).not.toHaveText("No sighting confirmed");
  await expect(page.getByLabel("How many to split off")).toHaveCount(0);

  await page.getByRole("link", { name: "Inventory" }).click();
  await expect(items).toHaveCount(3);
  for (const entry of ["60 m · Good3600 g", "60 m · Worn3600 g", "40 m · Good2400 g"]) {
    await expect(items.filter({ hasText: `Example rope${entry}` })).toHaveCount(1);
  }
  await expect(page.getByText("9600 g known, 0 weights missing")).toBeVisible();
  await expect(page.locator("img")).toHaveCount(2);
});

/** The hidden fields of the item's split form, with an entry that splits off one worn piece. */
async function openSplitForm(owner: APIRequestContext, item: string) {
  return { ...(await openForm(owner, item)), pieces: "1", distinction: "", condition: "worn" };
}

test("sending one split form twice splits once", async ({ ada }) => {
  const sling = await addItemDirectly(ada, { name: "Example sling", count: "3", weight: "50" });
  const form = await openSplitForm(ada, sling);

  const answers = await Promise.all([1, 2].map(() => ada.post(`${sling}/split`, { form })));

  for (const answer of answers) expect(await answer.text()).toContain("<dt>Condition</dt><dd>Worn</dd>");
  expect(await (await ada.get(sling)).text()).toContain("<dt>Count</dt><dd>2</dd>");
  expect(await (await ada.get("/")).text()).toContain("150 g known, 0 weights missing");
});

test("a split that is not possible changes no count", async ({ ada }) => {
  const sling = await addItemDirectly(ada, { name: "Example sling", count: "3", weight: "50" });
  const form = await openSplitForm(ada, sling);

  for (const [mistake, status] of [
    [{ pieces: "0" }, 400],
    [{ pieces: "1.5" }, 400],
    [{ condition: "lost" }, 400],
    [{ id: "guess" }, 400],
    [{ pieces: "3" }, 409],
    [{ pieces: "4" }, 409],
  ] as const) {
    const refusal = await ada.post(`${sling}/split`, { form: { ...form, ...mistake } });
    expect(refusal.status()).toBe(status);
    expect(await refusal.text()).toContain("Nothing was split");
  }

  expect(await (await ada.get("/")).text()).toMatch(/3 pieces.*150 g/s);
});

test("a photo of split pieces stays when the photo of the others is replaced", async ({ ada }) => {
  const sling = await addItemDirectly(ada, { name: "Example sling", count: "2" }, redPhoto);
  const split = await ada.post(`${sling}/split`, { form: await openSplitForm(ada, sling) });

  await ada.post(sling, { multipart: { ...(await openForm(ada, sling)), ...itemEntry(), photo: bluePhoto } });

  expect(await (await ada.get(`${new URL(split.url()).pathname}/photo`)).body()).toEqual(redPhoto.buffer);
});

test("an edit form opened before another change saves nothing and shows the item as it is now", async ({ page }) => {
  await signIn(page, "Ada");
  await addItem(page, "Example sling", { count: "3", weight: "50", condition: "Good", photo: redPhoto });
  const stale = await page.context().newPage();
  await stale.goto(page.url());
  await page.getByLabel("How many to split off").fill("1");
  await page.getByRole("button", { name: "Split off" }).click();
  await expect(fact(page, "Count")).toHaveText("1");
  await page.goto(stale.url());
  await page.locator("form", { hasText: "Who has it" }).getByLabel("Condition").selectOption("Broken");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(fact(page, "Condition")).toHaveText("Broken");

  await stale.getByLabel("Where it is").fill("Example shed");
  await choosePhoto(stale, bluePhoto);
  await stale.getByRole("button", { name: "Save changes" }).click();
  const refusal = stale.getByText("Nothing was saved, because the item changed after you opened this page.");
  await expect(refusal).toBeInViewport();
  await expect(refusal).toContainText("choose a new photo again");
  await stale.getByLabel("Where it is").fill("Example shed");
  await stale.getByRole("button", { name: "Save changes" }).click();

  await expect(fact(stale, "Location")).toHaveText("Example shed");
  await expect(fact(stale, "Condition")).toHaveText("Broken");
  await expect(fact(stale, "Count")).toHaveText("2");
  await stale.getByRole("link", { name: "Inventory" }).click();
  await expect(stale.getByText("150 g known, 0 weights missing")).toBeVisible();
});

test("an edit form opened before a change is refused, also with the current count or after a mistake", async ({ ada }) => {
  const slings = { name: "Example sling", count: "3", condition: "good" };
  const sling = await addItemDirectly(ada, slings);
  const stale = await openForm(ada, sling);
  await ada.post(`${sling}/split`, { form: await openSplitForm(ada, sling) });

  // One sling was lost, so 2 is what Ada counts without the one that was split off.
  expect((await ada.post(sling, { form: { ...stale, ...itemEntry({ ...slings, count: "2" }) } })).status()).toBe(409);
  const mistake = await ada.post(sling, { form: { ...stale, ...itemEntry({ ...slings, name: " " }) } });
  expect(mistake.status()).toBe(400);
  const corrected = { ...hiddenFields(await mistake.text()), ...itemEntry(slings) };
  expect((await ada.post(sling, { form: corrected })).status()).toBe(409);
  expect(await (await ada.get("/")).text()).toContain("0 g known, 3 weights missing");

  const beforeBroken = await openForm(ada, sling);
  const pair = { ...slings, count: "2" };
  await ada.post(sling, { form: { ...beforeBroken, ...itemEntry({ ...pair, condition: "broken" }) } });
  expect((await ada.post(sling, { form: { ...beforeBroken, change: crypto.randomUUID(), ...itemEntry(pair) } })).status()).toBe(409);
  expect((await ada.post(sling, { form: itemEntry(pair) })).status()).toBe(409);
  expect(await (await ada.get(sling)).text()).toContain("<dt>Condition</dt><dd>Broken</dd>");
});

test("sending one edit form twice saves it once and refuses neither", async ({ ada }) => {
  const sling = await addItemDirectly(ada, { name: "Example sling", count: "3" });
  const form = { ...(await openForm(ada, sling)), ...itemEntry({ name: "Example sling", count: "2" }) };

  const answers = await Promise.all([1, 2].map(() => ada.post(sling, { form })));

  expect(answers.map((answer) => answer.status())).toEqual([200, 200]);
  expect(await (await ada.get("/")).text()).toContain("0 g known, 2 weights missing");
});
