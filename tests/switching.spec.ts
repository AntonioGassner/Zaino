import type { APIRequestContext, Page } from "@playwright/test";
import { addItem, expect, redPhoto, signIn, test } from "./support/test.ts";

async function openAdasLamp(page: Page) {
  await signIn(page, "Ada");
  await addItem(page, "Example lamp", { photo: redPhoto });
}

async function expectNothingOfAdas(page: Page, lamp: string) {
  await expect(page.getByRole("heading", { name: "Bo's inventory" })).toBeVisible();
  await expect(page.getByText("No items yet")).toBeVisible();

  const kept = await page.evaluate(async () => ({
    local: localStorage.length,
    session: sessionStorage.length,
    caches: (await caches.keys()).length,
    databases: (await indexedDB.databases()).length,
  }));
  expect(kept).toEqual({ local: 0, session: 0, caches: 0, databases: 0 });

  // Going back shows a stored copy of a page if the browser has one.
  const visited: string[] = [];
  for (let steps = await page.evaluate(() => history.length); steps > 2; steps--) {
    await page.goBack();
    visited.push(page.url());
    await expect(page.locator("body")).not.toContainText(/Ada's|Example lamp/);
    await expect(page.locator("img")).toHaveCount(0);
  }
  expect(visited).toContain(lamp);
  expect((await page.goto(`${lamp}/photo`))!.status()).toBe(404);
}

async function expectSignedOut(request: APIRequestContext, session: string) {
  const answer = await request.get("/", { headers: { cookie: `__Host-session=${session}` } });
  expect(await answer.text()).toContain("Sign in with Google");
}

const sessionOf = async (page: Page) =>
  (await page.context().cookies()).find(({ name }) => name === "__Host-session")!.value;

test("after Ada signs out and Bo signs in, nothing of Ada's is left in the browser", async ({ page, request }) => {
  await openAdasLamp(page);
  const lamp = page.url();
  const adasSession = await sessionOf(page);

  await page.getByRole("link", { name: "Inventory" }).click();
  await page.getByRole("button", { name: "Sign out" }).click();
  await signIn(page, "Bo");

  await expectNothingOfAdas(page, lamp);
  await expectSignedOut(request, adasSession);
});

test("when Bo signs in without Ada signing out, nothing of Ada's is left in the browser", async ({ page, request }) => {
  await openAdasLamp(page);
  const lamp = page.url();
  const adasSession = await sessionOf(page);

  await page.goto("/auth/sign-in");
  await page.getByRole("link", { name: "Bo" }).click();

  await expectNothingOfAdas(page, lamp);
  await expectSignedOut(request, adasSession);
});

for (const leave of ["Ada signs out", "Bo signs in"]) {
  test(`when ${leave} in one tab, the other tabs stop showing Ada's items`, async ({ page, context }) => {
    await openAdasLamp(page);
    const other = await context.newPage();
    await other.goto("/");
    await expect(other.getByText("Example lamp")).toBeVisible();
    await expect(other.locator("img")).toHaveCount(1);
    const photo = await context.newPage();
    await photo.goto(`${page.url()}/photo`);
    await expect(photo.locator("img")).toHaveCount(1);

    if (leave === "Bo signs in") {
      await page.goto("/auth/sign-in");
      await page.getByRole("link", { name: "Bo" }).click();
      await expect(other.getByRole("heading", { name: "Bo's inventory" })).toBeVisible();
    } else {
      await page.getByRole("link", { name: "Inventory" }).click();
      await page.getByRole("button", { name: "Sign out" }).click();
      await expect(other.getByRole("link", { name: "Sign in with Google" })).toBeVisible();
    }

    for (const tab of [other, photo]) {
      await expect(tab.locator("body")).not.toContainText(/Ada|Example lamp/);
      await expect(tab.locator("img")).toHaveCount(0);
    }
  });
}
