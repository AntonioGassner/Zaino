import type { APIRequestContext } from "@playwright/test";
import {
  addItem,
  addItemDirectly,
  addSpace,
  depositDirectly,
  expect,
  fact,
  giveAccess,
  itemEntry,
  openForm,
  openSplitForm,
  signIn,
  test,
  withdrawDirectly,
} from "./support/test.ts";

test("Bo records a partly used canister with an estimate, and a measured amount later carries no estimate mark", async ({ page, bo }) => {
  await signIn(page, "Bo");
  await addItem(page, "Example canister", { condition: "Good" });
  await expect(page.locator("dt", { hasText: "Amount left" })).toHaveCount(0);
  const form = page.locator("form", { has: page.getByRole("button", { name: "Save changes" }) });
  await form.getByLabel("Supply that gets used up").selectOption("Partly used");
  await form.getByLabel("Grams left in one piece").fill("100");
  await form.getByLabel("This amount is an estimate").check();
  await form.getByRole("button", { name: "Save changes" }).click();
  await expect(fact(page, "Amount left")).toHaveText("Partly used, about 100 g (estimate)");
  await expect(form.getByLabel("This amount is an estimate")).toBeChecked();

  await page.goto("/");
  await expect(page.getByRole("listitem")).toContainText("Partly used, about 100 g (estimate)");
  await page.getByRole("link", { name: "Example canister" }).click();
  await form.getByLabel("Grams left in one piece").fill("90");
  await form.getByLabel("This amount is an estimate").uncheck();
  await form.getByRole("button", { name: "Save changes" }).click();
  await expect(fact(page, "Amount left")).toHaveText("Partly used, 90 g");

  const canister = new URL(page.url()).pathname;
  for (const [mistake, problem] of [
    [{ fill: "", amount: "90" }, "Say whether the supply is full or partly used"],
    [{ fill: "partial", amount: "0" }, "Give what is left in whole grams"],
    [{ fill: "empty" }, "Say whether the supply is full or partly used"],
  ] as const) {
    const refusal = await bo.post(canister, { form: { ...(await openForm(bo, canister)), ...itemEntry(mistake) } });
    expect(refusal.status()).toBe(400);
    expect(await refusal.text()).toContain(problem);
  }
  await page.reload();
  await expect(fact(page, "Amount left")).toHaveText("Partly used, 90 g");
});

test("Ada splits a partly used canister off her full ones", async ({ ada }) => {
  const canisters = await addItemDirectly(ada, { name: "Example canister", count: "3", condition: "good", fill: "full", amount: "230" });
  const form = { ...(await openSplitForm(ada, canisters)), condition: "good", fill: "partial", amount: "120", estimated: "on" };
  const split = await ada.post(`${canisters}/split`, { form });
  expect(await split.text()).toMatch(/Amount left<\/dt><dd>Partly used, about 120 g \(estimate\)<.*Count<\/dt><dd>1</s);
  expect(await (await ada.get(canisters)).text()).toMatch(/Amount left<\/dt><dd>Full, 230 g each, 460 g together<.*Count<\/dt><dd>2</s);
});

const full = { name: "Example canister", condition: "good", fill: "full", amount: "230" };
const partial = { ...full, fill: "partial", amount: "100" };

/** Someone with a role in the stash leaves their own new item there on that day. */
async function leave(person: APIRequestContext, stash: string, day: string, entry: Parameters<typeof itemEntry>[0]) {
  await addItemDirectly(person, entry);
  return depositDirectly(person, stash, entry!.name!, entry!.count, day);
}

/** The path of the deposit that the stash suggests, or undefined when it says that there is none. */
async function suggested(person: APIRequestContext, stash: string, wanted: Record<string, string>) {
  const page = await (await person.get(`${stash}?${new URLSearchParams(wanted)}`)).text();
  const suggestion = page.match(/<section role="status">(.*?)<\/section>/s)![1];
  if (suggestion.includes("here meets this request")) return undefined;
  return suggestion.match(/href="(\/deposits\/[^"]+)"/)![1];
}

test("the oldest usable supply that meets the request is suggested, and unsuitable older stock never is", async ({ app, cy, dia }) => {
  const stash = await addSpace(app, "stash", "Example Stash", dia);
  await giveAccess(dia, stash, cy);
  const kind = "Example canister";
  await leave(dia, stash, "2026-01-01", { ...full, condition: "spoiled" });
  await leave(dia, stash, "2026-01-02", { ...full, condition: "broken" });
  await leave(dia, stash, "2026-01-03", { ...full, condition: "" });
  await leave(dia, stash, "2026-01-04", { name: kind, condition: "good" });
  await leave(dia, stash, "2026-01-05", { ...full, name: "Example canister bag" });
  expect(await suggested(cy, stash, { kind })).toBeUndefined();
  expect(await (await cy.get(stash)).text()).toContain(`<dt>${kind}</dt><dd>None usable</dd>`);

  const newest = await leave(dia, stash, "2026-06-01", { ...full, distinction: "Screw valve" });
  expect(await suggested(cy, stash, { kind, fill: "full" })).toBe(newest);
  const older = await leave(cy, stash, "2026-05-01", { ...full, name: "example Canister", condition: "worn" });
  expect(await suggested(cy, stash, { kind, fill: "full" })).toBe(older);
  expect(await suggested(cy, stash, { kind, fill: "partial" })).toBeUndefined();
  const opened = await leave(dia, stash, "2026-04-01", partial);
  expect(await suggested(cy, stash, { kind, fill: "" })).toBe(opened);
  expect(await suggested(cy, stash, { kind, fill: "partial" })).toBe(opened);
  expect(await suggested(cy, stash, { kind, fill: "full" })).toBe(older);
  expect(await suggested(cy, stash, { kind, distinction: "Screw valve" })).toBe(newest);
  expect(await suggested(cy, stash, { kind: "Example tea" })).toBeUndefined();
});

test("supplies whose owners wrote the same text differently are one choice, and choosing it finds the oldest", async ({ page, app, dia }) => {
  const stash = await addSpace(app, "stash", "Example Stash", dia);
  await leave(dia, stash, "2026-04-01", { ...full, name: "Example  canister", distinction: "Screw  valve" });
  await leave(dia, stash, "2026-05-01", { ...full, distinction: "screw valve" });
  await signIn(page, "Dia");
  await page.goto(stash);
  await page.getByLabel("What has to set it apart").selectOption({ index: 1 });
  await page.getByRole("button", { name: "Suggest the oldest" }).click();
  await expect(page.getByRole("status")).toContainText("Deposited 1 April 2026");
  await expect(page.getByLabel("What you need").getByRole("option")).toHaveCount(1);
  await expect(page.getByLabel("What has to set it apart").getByRole("option")).toHaveText(["Nothing in particular", "Screw valve"]);
  await expect(page.getByLabel("What has to set it apart").getByRole("option", { selected: true })).toHaveText("Screw valve");
});

test("on a phone, long names of supplies widen neither their totals nor the choice of a kind", async ({ page, app, dia }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const stash = await addSpace(app, "stash", "Example Stash", dia);
  const name = "Example gas canister with a screw valve for winter trips";
  await addItemDirectly(dia, { name, condition: "good", fill: "full", amount: "230", distinction: `${name}, 230 g of a winter mix` });
  await depositDirectly(dia, stash, name);
  await signIn(page, "Dia");
  await page.goto(stash);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  const amount = (await page.locator("dd", { hasText: "1 full, 230 g" }).boundingBox())!;
  expect(amount.width).toBeGreaterThan(120);
  expect(amount.x + amount.width).toBeLessThanOrEqual(390);
});

test("with only spoiled tea Cy is suggested none, and still sees it", async ({ page, app, cy, dia }) => {
  const stash = await addSpace(app, "stash", "Example Stash", dia);
  await giveAccess(dia, stash, cy);
  await leave(dia, stash, "2026-01-15", { name: "Example tea", condition: "spoiled", fill: "full", amount: "50" });
  await signIn(page, "Cy");
  await page.goto(stash);
  await page.getByRole("button", { name: "Suggest the oldest" }).click();
  await expect(page.getByRole("status")).toHaveText("No usable Example tea here meets this request");
  await expect(fact(page, "Example tea")).toHaveText("None usable");
  await expect(page.getByRole("listitem")).toHaveText([/Example tea.*Spoiled · Full, 50 g · Owner: Dia · Unavailable/]);
});

test("like supplies stay apart by owner, day and condition, and only a guess marks their total", async ({ app, cy, dia }) => {
  const stash = await addSpace(app, "stash", "Example Stash", dia);
  await giveAccess(dia, stash, cy);
  await leave(dia, stash, "2026-03-05", full);
  await leave(cy, stash, "2026-03-05", full);
  await leave(dia, stash, "2026-03-06", full);
  await leave(dia, stash, "2026-03-05", { ...full, condition: "worn" });
  await leave(dia, stash, "2026-03-05", partial);
  const total = async () => (await (await cy.get(stash)).text()).match(/<dt>Example canister<\/dt><dd>(.*?)</)![1];
  const batches = (await (await cy.get(stash)).text()).match(/<li>.*?<\/li>/gs)!;
  expect(batches).toHaveLength(5);
  expect(batches.filter((batch) => batch.includes("Owner: Cy"))).toHaveLength(1);
  expect(batches.filter((batch) => batch.includes("Worn"))).toHaveLength(1);
  expect(batches.filter((batch) => batch.includes("6 March 2026"))).toHaveLength(1);
  expect(await total()).toBe("4 full and 1 partly used, 1020 g");
  await leave(dia, stash, "2026-03-07", { ...full, amount: "" });
  expect(await total()).toBe("5 full and 1 partly used, 1020 g, 1 amount missing");
  await leave(dia, stash, "2026-03-07", { ...partial, estimated: "on" });
  expect(await total()).toBe("5 full and 2 partly used, about 1120 g (estimate), 1 amount missing");
});

test("saving twice what is left in one of two canisters leaves the other one full, also after the first is taken", async ({ app, dia }) => {
  const stash = await addSpace(app, "stash", "Example Stash", dia);
  const both = await leave(dia, stash, "2026-03-05", { ...full, count: "2" });
  const form = { ...(await openForm(dia, both)), pieces: "1", fill: "partial", amount: "100", estimated: "on" };
  const save = async () => new URL((await dia.post(`${both}/amount`, { form })).url()).pathname;
  const opened = await save();
  expect(opened).not.toBe(both);
  expect(await save()).toBe(opened);
  const total = async () => (await (await dia.get(stash)).text()).match(/<dt>Example canister<\/dt><dd>(.*?)</)![1];
  expect(await total()).toBe("1 full and 1 partly used, about 330 g (estimate)");
  expect(await suggested(dia, stash, { kind: "Example canister", fill: "full" })).toBe(both);

  await withdrawDirectly(dia, opened);
  await save();
  expect(await total()).toBe("1 full, 230 g");
});
