import { expect, test as base, type APIRequestContext, type Page, type PlaywrightWorkerArgs } from "@playwright/test";
import { initialize, startApp, temporaryState, type App } from "./app.ts";
import { startProvider, type Flaw, type Person, type Provider } from "./provider.ts";

export { expect };

/** For tests that start their own app. Each worker keeps one provider, and each test gets an Ada and a Bo no app has seen. */
export const testWithoutApp = base.extend<{ newPeople: void }, { provider: Provider }>({
  provider: [
    async ({}, use) => {
      const provider = await startProvider();
      await use(provider);
      provider.stop();
    },
    { scope: "worker" },
  ],
  newPeople: [
    async ({ provider }, use) => {
      provider.replacePeople();
      await use();
    },
    { auto: true },
  ],
});

/** Direct requests with a person's own session, sent the way the app's forms send them. */
function signedIn(person: Person) {
  return async (
    { playwright, app }: PlaywrightWorkerArgs & { app: App },
    use: (requests: APIRequestContext) => Promise<void>,
  ) => {
    const requests = await playwright.request.newContext({ baseURL: app.url, extraHTTPHeaders: { origin: app.url } });
    await signInDirectly(requests, person);
    await use(requests);
    await requests.dispose();
  };
}

/** Each worker also keeps one app running, where every test's Ada and Bo start with empty inventories. */
export const test = testWithoutApp.extend<{ ada: APIRequestContext; bo: APIRequestContext }, { app: App }>({
  app: [
    async ({ provider }, use) => {
      using state = temporaryState();
      initialize(state.path);
      await using app = await startApp(state.path, provider);
      await use(app);
    },
    { scope: "worker" },
  ],
  ada: signedIn("Ada"),
  bo: signedIn("Bo"),
  baseURL: async ({ app }, use) => use(app.url),
});

export async function signIn(page: Page, person: Person) {
  await page.goto("/");
  await page.getByRole("link", { name: "Sign in with Google" }).click();
  await page.getByRole("link", { name: person }).click();
}

export async function addItem(page: Page, name: string, weight = "") {
  await page.goto("/");
  await page.getByRole("link", { name: "Add an item" }).click();
  await page.getByLabel("Name").fill(name);
  await page.getByLabel("Weight in grams").fill(weight);
  await page.getByRole("button", { name: "Add item" }).click();
  await expect(page.getByRole("heading", { name })).toBeVisible();
}

/** Goes through the identity flow with direct requests and returns the app's answer to the identity. */
export async function signInDirectly(request: APIRequestContext, person: Person, flaw?: Flaw) {
  const start = await request.get("/auth/sign-in", { maxRedirects: 0 });
  const choice = new URL(start.headers().location!);
  choice.searchParams.set("person", person);
  if (flaw) choice.searchParams.set("flaw", flaw);
  return request.get(choice.href);
}

/** The hidden fields of a freshly opened add form. */
export async function openAddForm(owner: APIRequestContext): Promise<Record<string, string>> {
  const page = await (await owner.get("/items/new")).text();
  return Object.fromEntries([...page.matchAll(/type="hidden" name="(\w+)" value="([^"]*)"/g)].map(([, name, value]) => [name, value]));
}

/** Adds an item with direct requests and returns its path. */
export async function addItemDirectly(owner: APIRequestContext, name: string, weight = "") {
  const added = await owner.post("/items", { form: { ...(await openAddForm(owner)), name, weight } });
  expect(added.status()).toBe(200);
  return new URL(added.url()).pathname;
}
