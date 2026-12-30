import type { APIRequestContext, Page } from "@playwright/test";
import { expect, signIn, test } from "./support/test.ts";

// Phones keep pages for the back button. Playwright turns that off unless told otherwise.
test.use({ launchOptions: { ignoreDefaultArgs: ["--disable-back-forward-cache"] } });

async function openAdasLamp(page: Page) {
  await signIn(page, "Ada");
  await page.getByRole("link", { name: "Add an item" }).click();
  await page.getByLabel("Name").fill("Example lamp");
  await page.getByRole("button", { name: "Add item" }).click();
  await expect(page.getByRole("heading", { name: "Example lamp" })).toBeVisible();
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
  }
  expect(visited).toContain(lamp);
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
