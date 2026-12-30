import { addItem, addItemDirectly, addKitDirectly, expect, itemEntry, openForm, redPhoto, signIn, test } from "./support/test.ts";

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

test("a kit follows its items through edits and splits", async ({ ada }) => {
  const ropes = await addItemDirectly(ada, { name: "Example rope", count: "2", weight: "3600" });
  const kit = await addKitDirectly(ada, "Example kit", [ropes]);

  await ada.post(`${ropes}/split`, { form: { ...(await openForm(ada, ropes)), pieces: "1", distinction: "", condition: "worn" } });
  await ada.post(ropes, { form: { ...(await openForm(ada, ropes)), ...itemEntry({ name: "Example long rope", weight: "3600" }) } });

  const page = await (await ada.get(kit)).text();
  expect(page).toContain("7200 g known, 0 weights missing");
  expect(page).toMatch(/<ul.*Example long rope.*<\/ul>/s);
  expect(page).toMatch(/<ul.*Worn.*<\/ul>/s);
});

test("a kit with a missing name or something that is not Ada's gear is not saved", async ({ ada, bo }) => {
  const lamp = await addItemDirectly(ada, { name: "Example lamp" });
  const pot = await addItemDirectly(bo, { name: "Example pot" });
  const kit = await addKitDirectly(ada, "Example kit", [lamp]);
  const id = (path: string) => path.split("/").at(-1)!;

  for (const mistake of [{ name: " " }, { name: "x".repeat(201) }, { "items[]": id(pot) }, { "items[]": "guess" }]) {
    for (const path of ["/kits", kit]) {
      const form = { ...(await openForm(ada, "/kits/new")), name: "Changed", "items[]": id(lamp), ...mistake };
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

test("sending one kit form twice makes one kit", async ({ ada }) => {
  const lamp = await addItemDirectly(ada, { name: "Example lamp" });
  const form = { ...(await openForm(ada, "/kits/new")), name: "Example kit", "items[]": lamp.split("/").at(-1)! };

  for (const _ of [1, 2]) expect((await ada.post("/kits", { form })).status()).toBe(200);

  expect((await (await ada.get("/kits")).text()).match(/<li>/g)).toHaveLength(1);
});
