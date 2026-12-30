import { expect, test as base, type APIRequestContext, type Page, type PlaywrightWorkerArgs } from "@playwright/test";
import { readFileSync } from "node:fs";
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

/** What the item form sends when only a name is filled in, with changes. */
export function itemEntry(changes: Partial<Record<keyof typeof emptyEntry, string>> = {}) {
  return { ...emptyEntry, ...changes };
}

const emptyEntry = { name: "Example lamp", count: "1", weight: "", distinction: "", condition: "", holder: "", location: "" };

interface Choices {
  count?: string;
  weight?: string;
  distinction?: string;
  condition?: string;
  photo?: Photo;
}

export async function addItem(page: Page, name: string, choices: Choices = {}) {
  const { count = "1", weight = "", distinction = "", condition = "Unknown", photo } = choices;
  await page.goto("/");
  await page.getByRole("link", { name: "Add an item" }).click();
  await page.getByLabel("Name").fill(name);
  await page.getByLabel("How many").fill(count);
  await page.getByLabel("Weight in grams").fill(weight);
  await page.getByLabel("What sets it apart").fill(distinction);
  await page.getByLabel("Condition").selectOption(condition);
  if (photo) await choosePhoto(page, photo);
  await page.getByRole("button", { name: "Add item" }).click();
  await expect(page.getByRole("heading", { name })).toBeVisible();
}

/** What the item's page says about one of its facts. */
export function fact(page: Page, name: string) {
  return page.locator("dt", { hasText: name }).locator("+ dd");
}

/** Chooses a photo once the page lets a person do so, which Playwright would not wait for. */
export async function choosePhoto(page: Page, photo: Photo) {
  await expect(page.getByLabel("Photo")).toBeEnabled();
  await page.getByLabel("Photo").setInputFiles(photo);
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
export const openAddForm = (owner: APIRequestContext) => openForm(owner, "/items/new");

/** The hidden fields of the forms on a freshly opened page. */
export async function openForm(owner: APIRequestContext, path: string) {
  return hiddenFields(await (await owner.get(path)).text());
}

/** The hidden fields of the item's split form, with an entry that splits off one worn piece. */
export async function openSplitForm(owner: APIRequestContext, item: string) {
  return { ...(await openForm(owner, item)), pieces: "1", distinction: "", condition: "worn" };
}

export function hiddenFields(page: string): Record<string, string> {
  return Object.fromEntries([...page.matchAll(/type="hidden" name="(\w+)" value="([^"]*)"/g)].map(([, name, value]) => [name, value]));
}

/** A generated picture of one colour, as a form sends it. */
function photo(name: string) {
  return { name, mimeType: "image/jpeg", buffer: readFileSync(`tests/support/photos/${name}`) };
}

export const redPhoto = photo("red-lamp.jpg");
export const bluePhoto = photo("blue-lamp.jpg");
/** Blue, and stored in several passes as many websites and editors do. */
export const progressivePhoto = photo("progressive.jpg");

type Photo = typeof redPhoto;

/** Adds an item with direct requests and returns its path. */
export async function addItemDirectly(owner: APIRequestContext, entry: Parameters<typeof itemEntry>[0], photo?: Photo) {
  const fields = { ...(await openAddForm(owner)), ...itemEntry(entry) };
  const added = await owner.post("/items", { multipart: photo ? { ...fields, photo } : fields });
  expect(added.status()).toBe(200);
  return new URL(added.url()).pathname;
}

/** Makes a kit of the items at these paths with direct requests and returns its path. */
export async function addKitDirectly(owner: APIRequestContext, name: string, items: string[]) {
  const form = new URLSearchParams({ ...(await openForm(owner, "/kits/new")), name });
  for (const item of items) form.append("items[]", item.replace("/items/", ""));
  const added = await owner.post("/kits", { data: form.toString(), headers: { "content-type": "application/x-www-form-urlencoded" } });
  expect(added.status()).toBe(200);
  return new URL(added.url()).pathname;
}
