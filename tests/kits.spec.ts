import {
  addItem,
  addItemDirectly,
  addKitDirectly,
  expect,
  idOf,
  itemEntry,
  openForm,
  openSplitForm,
  redPhoto,
  signIn,
  test,
} from "./support/test.ts";

test("Ada's only stove is in two kits and counts once in her inventory", async ({ page }) => {
  await signIn(page, "Ada");
  await addItem(page, "Example stove", { weight: "300", photo: redPhoto });
  const stove = page.url();
  await addItem(page, "Example lamp");
  const items = page.getByRole("listitem");

  for (const name of ["Example summer kit", "Example winter kit"]) {
    await page.getByRole("link", { name: "Inventory" }).click();
    await page.getByRole("link", { name: "Kits" }).click();
    await page.getByRole("link", { name: "Make a kit" }).click();
    await page.getByLabel("Name").fill(name);
    await page.getByRole("checkbox", { name: "Example stove" }).check();
    await page.getByRole("button", { name: "Make kit" }).click();
    await expect(page.getByRole("heading", { name })).toBeVisible();
  }

  for (const name of ["Example summer kit", "Example winter kit"]) {
    await page.getByRole("link", { name: "Kits" }).click();
    await page.getByRole("link", { name }).click();
    await expect(page.getByText("300 g known, 0 weights missing")).toBeVisible();
    await expect(items).toHaveText(["Example stove300 g"]);
    await items.getByRole("link").click();
    expect(page.url()).toBe(stove);
    await page.goBack();
  }
  await page.getByRole("link", { name: "Kits" }).click();
  await page.getByRole("link", { name: "Inventory" }).click();
  await expect(page.getByText("300 g known, 1 weight missing")).toBeVisible();
  await expect(items).toHaveText(["Example lampUnknown weight", "Example stove300 g"]);
});

test("Ada renames a kit and changes what is in it", async ({ page }) => {
  await signIn(page, "Ada");
  await addItem(page, "Example lamp", { weight: "100" });
  await addItem(page, "Example stove", { weight: "300" });
  await page.goto("/kits/new");
  await page.getByLabel("Name").fill("Example kit");
  await page.getByRole("checkbox", { name: "Example lamp" }).check();
  await page.getByRole("button", { name: "Make kit" }).click();
  await expect(page.getByRole("checkbox", { name: "Example lamp" })).toBeChecked();

  await page.getByLabel("Name").fill("Example cooking kit");
  await page.getByRole("checkbox", { name: "Example lamp" }).uncheck();
  await page.getByRole("checkbox", { name: "Example stove" }).check();
  await page.getByRole("button", { name: "Save changes" }).click();

  await expect(page.getByRole("heading", { name: "Example cooking kit" })).toBeVisible();
  await expect(page.getByRole("listitem")).toHaveText(["Example stove300 g"]);
  await page.getByRole("link", { name: "Kits" }).click();
  await expect(page.getByRole("listitem")).toHaveText(["Example cooking kit"]);
});

test("on a phone, Ada can read the names of similar unweighed items when she chooses them for a kit", async ({ page, ada }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const names = ["Example headlamp with a red filter", "Example headlamp with a wide beam"];
  for (const name of names) await addItemDirectly(ada, { name, distinction: "With a spare battery" });
  await signIn(page, "Ada");
  await page.goto("/kits/new");
  for (const name of names) {
    const choice = page.locator("label", { has: page.getByRole("checkbox", { name }) });
    expect((await choice.locator(".name").boundingBox())!.width).toBeGreaterThan(120);
    await expect(choice).toContainText("Unknown weight");
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test("a kit follows its items through edits and splits", async ({ ada }) => {
  const ropes = await addItemDirectly(ada, { name: "Example rope", count: "2", weight: "3600" });
  const kit = await addKitDirectly(ada, "Example kit", [ropes]);

  await ada.post(`${ropes}/split`, { form: await openSplitForm(ada, ropes) });
  await ada.post(ropes, { form: { ...(await openForm(ada, ropes)), ...itemEntry({ name: "Example long rope", weight: "3600" }) } });

  const page = await (await ada.get(kit)).text();
  expect(page).toContain("7200 g known, 0 weights missing");
  expect(page).toMatch(/<ul.*Example long rope.*<\/ul>/s);
  expect(page).toMatch(/<ul.*Worn.*<\/ul>/s);
});

test("a kit form opened before a split or another change saves nothing and shows the kit as it is now", async ({ page, ada }) => {
  const ropes = await addItemDirectly(ada, { name: "Example rope", count: "2", weight: "3600" });
  const kit = await addKitDirectly(ada, "Example kit", [ropes]);
  await signIn(page, "Ada");
  await page.goto(kit);
  await ada.post(`${ropes}/split`, { form: await openSplitForm(ada, ropes) });

  await page.getByLabel("Name").fill("Example caving kit");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("alert")).toHaveText(/^Nothing was saved, because the kit changed after you opened this page\./);
  await expect(page.getByRole("alert")).toBeInViewport();
  await expect(page.getByRole("heading", { name: "Example kit" })).toBeVisible();
  const stale = await openForm(ada, kit);
  await page.getByLabel("Name").fill("Example caving kit");
  await page.getByRole("button", { name: "Save changes" }).click();

  await expect(page.getByRole("heading", { name: "Example caving kit" })).toBeVisible();
  await expect(page.getByText("7200 g known, 0 weights missing")).toBeVisible();
  await expect(page.getByRole("listitem")).toHaveCount(2);
  for (const form of [stale, {}]) expect((await ada.post(kit, { form: { ...form, name: "Example old kit" } })).status()).toBe(409);
  expect(await (await ada.get(kit)).text()).toMatch(/Example caving kit.*7200 g known/s);
});

test("a kit with a missing name or something that is not Ada's gear is not saved", async ({ ada, bo }) => {
  const lamp = await addItemDirectly(ada, { name: "Example lamp" });
  const pot = await addItemDirectly(bo, { name: "Example pot" });
  const kit = await addKitDirectly(ada, "Example kit", [lamp]);
  const opened = { ...(await openForm(ada, "/kits/new")), ...(await openForm(ada, kit)) };

  for (const mistake of [{ name: " " }, { name: "x".repeat(201) }, { "items[]": idOf(pot) }, { "items[]": "guess" }]) {
    for (const path of ["/kits", kit]) {
      const form = { ...opened, name: "Changed", "items[]": idOf(lamp), ...mistake };
      const refusal = await ada.post(path, { form });
      expect(refusal.status()).toBe(400);
      expect(await refusal.text()).not.toContain("Example pot");
    }
  }

  const kits = await (await ada.get("/kits")).text();
  expect(kits).toContain("Example kit");
  expect(kits).not.toContain("Changed");
  expect(await (await ada.get(kit)).text()).toMatch(/<ul.*Example lamp.*<\/ul>/s);
});

test("sending one kit form twice makes one kit and changes it once", async ({ ada }) => {
  const lamp = await addItemDirectly(ada, { name: "Example lamp" });
  const opened = await openForm(ada, "/kits/new");
  const form = { ...opened, name: "Example kit", "items[]": idOf(lamp) };

  for (const _ of [1, 2]) expect((await ada.post("/kits", { form })).status()).toBe(200);

  expect((await (await ada.get("/kits")).text()).match(/<li>/g)).toHaveLength(1);
  const kit = `/kits/${opened.id}`;
  const change = { ...(await openForm(ada, kit)), name: "Example light kit" };
  for (const _ of [1, 2]) expect((await ada.post(kit, { form: change })).status()).toBe(200);
  expect(await (await ada.get(kit)).text()).toMatch(/Example light kit.*Nothing in this kit yet/s);
});
