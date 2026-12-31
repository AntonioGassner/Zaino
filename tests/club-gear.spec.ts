import { clientOf, refusal, use } from "./support/agent.ts";
import {
  addItemDirectly,
  addSpace,
  depositDirectly,
  expect,
  fact,
  giveAccess,
  idOf,
  itemEntry,
  lendDirectly,
  openForm,
  recordsOf,
  signIn,
  test,
} from "./support/test.ts";

const good = { name: "Example rope", condition: "good", location: "Example Shed" };

test("the club's rope at a known shed is available although nobody has it, on the phone and for the agent", async ({ page, app, ada, dia }) => {
  const club = await addSpace(app, "association", "Example Club", dia);
  const rope = await addItemDirectly(dia, good, undefined, club);
  await signIn(page, "Dia");
  await page.goto(rope);
  await expect(fact(page, "Owner")).toHaveText("Example Club");
  await expect(fact(page, "Last recorded holder")).toHaveText("Unknown");
  await expect(fact(page, "Availability")).toHaveText("Available");
  const agent = await clientOf(app, dia);
  expect(await use(agent, "read_item", { item: idOf(rope) })).toMatchObject({ owner: "Example Club", holder: null, availability: "Available", usable: 1 });
  expect(await use(agent, "list_borrowed")).toEqual([]);

  for (const [entry, association, availability, usable] of [
    [{ ...good, location: "" }, club, "Unknown", 0],
    [{ ...good, condition: "" }, club, "Unknown", 0],
    [{ ...good, condition: "broken" }, club, "Unavailable", 0],
    [good, undefined, "Unknown", 0],
  ] as const) {
    const item = await addItemDirectly(dia, entry, undefined, association);
    await page.goto(item);
    await expect(fact(page, "Availability")).toHaveText(availability);
    expect(await use(agent, "read_item", { item: idOf(item) })).toMatchObject({ availability, usable });
  }
  expect((await ada.get(rope)).status()).toBe(404);
});

test("gear of the club can be edited while all of it is lent, on the phone and by the agent", async ({ page, app, dia }) => {
  const club = await addSpace(app, "association", "Example Club", dia);
  const rope = await addItemDirectly(dia, { name: "Example rope", condition: "good" }, undefined, club);
  await lendDirectly(dia, rope, { name: "Fay" });
  await signIn(page, "Dia");
  await page.goto(rope);
  await page.getByLabel("Where it is").fill("Example shed");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(fact(page, "Location")).toHaveText("Example shed, when it is not lent");
  const agent = await clientOf(app, dia);
  const { version } = await use(agent, "read_item", { item: idOf(rope) });
  const renamed = await use(agent, "update_item", { item: idOf(rope), version, name: "Example long rope", heldByOwner: false });
  expect(renamed).toMatchObject({ name: "Example long rope", holder: "Fay", heldCount: 0 });
});

test("the club's usable pieces are those at the shed and in the stash, without the lent ones, and outsiders change none", async ({ app, ada, bo, cy, dia }) => {
  const club = await addSpace(app, "association", "Example Club", dia);
  await giveAccess(dia, club, cy);
  const stash = await addSpace(app, "stash", "Example Stash", dia);
  const slings = await addItemDirectly(dia, { ...good, name: "Example sling", count: "6" }, undefined, club);
  await depositDirectly(dia, stash, "Example sling", "2");
  const [dias, cys, bos] = [await clientOf(app, dia), await clientOf(app, cy), await clientOf(app, bo)];
  const item = idOf(slings);
  const page = async () => (await (await cy.get(slings)).text()).match(/<dl>.*<\/dl>/s)![0];
  expect(await page()).toMatch(/Example Shed: 4, Example Stash: 2<.*Availability<\/dt><dd>Available</s);
  expect(await use(cys, "read_item", { item })).toMatchObject({ usable: 6, onHand: 4, heldCount: 0, stored: [{ stash: "Example Stash", count: 2 }] });

  const loan = await lendDirectly(dia, slings, { name: "Fay" });
  expect(await page()).toContain("<dt>Availability</dt><dd>Available, 5 of 6</dd>");
  const lent = await use(dias, "read_item", { item });
  expect(lent).toMatchObject({ usable: 5, onHand: 3, count: 6 });

  const before = await recordsOf(dia, [club, slings, stash]);
  const opened = { ...(await openForm(dia, slings)), ...itemEntry({ name: "Taken", count: "1" }), pieces: "1", person: "", id: crypto.randomUUID() };
  for (const [path, status] of [[slings, 404], [`${slings}/lend`, 404], [`${slings}/split`, 404]] as const) {
    expect((await ada.post(path, { form: opened })).status(), path).toBe(status);
    expect((await cy.post(path, { form: opened })).status(), path).toBe(403);
  }
  for (const path of [club, slings]) expect((await bo.get(path)).status(), path).toBe(404);
  for (const [tool, input] of [
    ["list_items", { space: idOf(club) }],
    ["read_item", { item }],
    ["update_item", { item, version: lent.version, count: 1 }],
  ] as const) {
    expect(await refusal(bos, tool, input)).toBe("There is nothing here that you can see.");
  }
  expect(await refusal(cys, "update_item", { item, version: lent.version, count: 1 })).toContain("Only an administrator");
  expect(await recordsOf(dia, Object.keys(before))).toEqual(before);

  await use(dias, "return_loan", { loan: idOf(loan), version: lent.loans[0].version });
  expect(await use(dias, "read_item", { item })).toMatchObject({ usable: 6, onHand: 4, holder: null, heldCount: 0 });
});
