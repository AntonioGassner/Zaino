import type { APIRequestContext } from "@playwright/test";
import { alter, type App } from "./support/app.ts";
import { addItem, addItemDirectly, expect, fact, itemEntry, openForm, openSplitForm, signIn, test } from "./support/test.ts";

/** Makes every confirmed sighting so far one of 5 March 2026. */
function backdateSightings(app: App) {
  alter(app, "d1/miniflare-D1DatabaseObject", "UPDATE items SET last_checked_at = unixepoch('2026-03-05 12:00') WHERE last_checked_at NOT NULL");
}

/** Everything that the page of the item says about it. */
async function shownFacts(owner: APIRequestContext, item: string) {
  const page = await (await owner.get(item)).text();
  return Object.fromEntries([...page.matchAll(/<dt>(.*?)<\/dt><dd>(.*?)<\/dd>/g)].map(([, name, value]) => [name, value]));
}

test("an item shows six separate facts, each unknown until Ada records it", async ({ page }) => {
  await signIn(page, "Ada");
  await addItem(page, "Example drill");
  const facts = ["Owner", "Last recorded holder", "Location", "Condition", "Availability", "Last checked"];
  const shown = async () => Promise.all(facts.map((name) => fact(page, name).textContent()));
  expect(await shown()).toEqual(["Ada", "Unknown", "Unknown", "Unknown", "Unknown", "No sighting confirmed"]);

  await page.getByLabel("Condition").selectOption("Good");
  await page.getByLabel("Who has it").selectOption("I have it");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(fact(page, "Condition")).toHaveText("Good");
  expect(await shown()).toEqual(["Ada", "Ada", "Unknown", "Good", "Unknown", "No sighting confirmed"]);

  await page.getByLabel("Where it is").fill("Example shed");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(fact(page, "Location")).toHaveText("Example shed");
  expect(await shown()).toEqual(["Ada", "Ada", "Example shed", "Good", "Available", "No sighting confirmed"]);
});

test("availability is only certain when the facts it depends on are known", async ({ ada }) => {
  const drill = await addItemDirectly(ada, { name: "Example drill" });
  const known = { condition: "good", holder: "owner", location: "Example shed" };

  for (const [facts, availability] of [
    [known, "Available"],
    [{ ...known, condition: "worn" }, "Available"],
    [{ ...known, condition: "" }, "Unknown"],
    [{ ...known, holder: "" }, "Unknown"],
    [{ ...known, location: "" }, "Unknown"],
    [{ ...known, condition: "broken" }, "Unavailable"],
    [{ ...known, condition: "spoiled" }, "Unavailable"],
    [{ condition: "broken" }, "Unavailable"],
  ] as const) {
    const page = await (await ada.post(drill, { form: { ...(await openForm(ada, drill)), ...itemEntry(facts) } })).text();
    expect(page).toContain(`<dt>Availability</dt><dd>${availability}</dd>`);
  }
});

test("otherwise similar ropes with different elasticity can be told apart", async ({ page }) => {
  await signIn(page, "Ada");
  for (const elasticity of ["60 m, dynamic", "60 m, static"]) {
    await addItem(page, "Example rope");
    await page.getByLabel("What sets it apart").fill(elasticity);
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(fact(page, "Sets it apart")).toHaveText(elasticity);
  }

  await page.getByRole("link", { name: "Inventory" }).click();

  await expect(page.getByRole("listitem").filter({ hasText: "60 m, dynamic" })).toHaveCount(1);
  await expect(page.getByRole("listitem").filter({ hasText: "60 m, static" })).toHaveCount(1);
});

test("only a confirmed sighting changes when a rope was last checked", async ({ page, app }) => {
  const seen = page.getByRole("button", { name: "I have just seen it" });
  await signIn(page, "Ada");
  await addItem(page, "Example rope");
  await seen.click();
  await expect(fact(page, "Last checked")).toHaveText(/^\d+ \w+ 20\d\d$/);
  backdateSightings(app);

  await page.getByLabel("Name").fill("Example long rope");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("heading", { name: "Example long rope" })).toBeVisible();
  await expect(fact(page, "Last checked")).toHaveText("5 March 2026");

  await seen.click();
  await expect(fact(page, "Last checked")).not.toHaveText("5 March 2026");
  const checked = await fact(page, "Last checked").locator("time").getAttribute("datetime");
  expect(Math.abs(Date.now() - Date.parse(checked!))).toBeLessThan(60_000);
});

test("marking a drill broken makes it unavailable and changes no other fact", async ({ ada, app }) => {
  const known = { name: "Example drill", condition: "good", holder: "owner", location: "Example shed" };
  const drill = await addItemDirectly(ada, known);
  await ada.post(`${drill}/sighting`, { form: await openForm(ada, drill) });
  backdateSightings(app);
  const before = await shownFacts(ada, drill);
  expect(before).toMatchObject({ Owner: "Ada", "Last recorded holder": "Ada", Location: "Example shed", Condition: "Good", Availability: "Available" });
  expect(before["Last checked"]).toContain("2026-03-05");

  await ada.post(drill, { form: { ...(await openForm(ada, drill)), ...itemEntry({ ...known, condition: "broken" }) } });

  expect(await shownFacts(ada, drill)).toEqual({ ...before, Condition: "Broken", Availability: "Unavailable" });
});

test("splitting changes the last checked date, holder and location of neither part", async ({ ada, app }) => {
  const known = { name: "Example rope", count: "3", weight: "3600", condition: "good", holder: "owner", location: "Example shed" };
  const ropes = await addItemDirectly(ada, known);
  await ada.post(`${ropes}/sighting`, { form: await openForm(ada, ropes) });
  backdateSightings(app);
  const before = await shownFacts(ada, ropes);
  expect(before).toMatchObject({ "Last recorded holder": "Ada", Location: "Example shed", Availability: "Available" });
  expect(before["Last checked"]).toContain("2026-03-05");

  const split = await ada.post(`${ropes}/split`, { form: await openSplitForm(ada, ropes) });

  const worn = new URL(split.url()).pathname;
  expect(await shownFacts(ada, ropes)).toEqual({ ...before, Count: "2", Weight: "3600 g each, 7200 g together" });
  expect(await shownFacts(ada, worn)).toEqual({ ...before, Condition: "Worn", Count: "1", Weight: "3600 g" });
});
