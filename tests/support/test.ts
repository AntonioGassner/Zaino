import { expect, test as base, type APIRequestContext, type Page } from "@playwright/test";
import { initialize, startApp, temporaryState, type App } from "./app.ts";
import { startProvider, type Flaw, type Person, type Provider } from "./provider.ts";

export { expect };

/** Each worker keeps one app and provider running. Each test gets an Ada and a Bo with empty inventories. */
export const test = base.extend<{ newPeople: void; ada: APIRequestContext; bo: APIRequestContext }, { app: App; provider: Provider }>({
  provider: [
    async ({}, use) => {
      const provider = await startProvider();
      await use(provider);
      provider.stop();
    },
    { scope: "worker" },
  ],
  app: [
    async ({ provider }, use) => {
      using state = temporaryState();
      initialize(state.path);
      await using app = await startApp(state.path, provider);
      await use(app);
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
  // Direct requests with a person's own session, sent the way the app's forms send them.
  ada: async ({ playwright, app }, use) => {
    const ada = await playwright.request.newContext({ baseURL: app.url, extraHTTPHeaders: { origin: app.url } });
    await signInDirectly(ada, "Ada");
    await use(ada);
    await ada.dispose();
  },
  bo: async ({ playwright, app }, use) => {
    const bo = await playwright.request.newContext({ baseURL: app.url, extraHTTPHeaders: { origin: app.url } });
    await signInDirectly(bo, "Bo");
    await use(bo);
    await bo.dispose();
  },
  baseURL: async ({ app }, use) => use(app.url),
});

export async function signIn(page: Page, person: Person) {
  await page.goto("/");
  await page.getByRole("link", { name: "Sign in with Google" }).click();
  await page.getByRole("link", { name: person }).click();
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
