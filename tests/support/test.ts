import { expect, test as base, type APIRequestContext, type Locator, type Page, type PlaywrightWorkerArgs } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { spaceStatements } from "../../scripts/add-space.ts";
import { permitStatement } from "../../scripts/permit-supply.ts";
import { alter, initialize, startApp, temporaryState, type App } from "./app.ts";
import { startProvider, type Flaw, type Person, type Provider } from "./provider.ts";

export { expect };

/** For tests that start their own app. Each worker keeps one provider, and each test gets people no app has seen. */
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

/** Direct requests as each of the fictional people. */
export type People = Record<Lowercase<Person>, APIRequestContext>;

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

/** Each worker also keeps one app running, where every test's people start with empty inventories and no shared spaces. */
export const test = testWithoutApp.extend<People, { app: App }>({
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
  cy: signedIn("Cy"),
  dia: signedIn("Dia"),
  baseURL: async ({ app }, use) => use(app.url),
});

/** What a request sends that comes from the app's own page with a guessed session. */
export const signedOut = (app: App) => ({ headers: { origin: app.url, cookie: "__Host-session=guess" } });

/** The identifier in the path of a record or a space, as forms and agents use it. */
export const idOf = (path: string) => path.split("/").at(-1)!;

export async function signIn(page: Page, person: Person) {
  await page.goto("/");
  await page.getByRole("link", { name: "Sign in with Google" }).click();
  await page.getByRole("link", { name: person }).click();
}

/** What the item form sends when only a name is filled in, with changes. */
export function itemEntry(changes: Partial<Record<keyof typeof emptyEntry | "estimated", string>> = {}) {
  return { ...emptyEntry, ...changes };
}

const emptyEntry = {
  ...{ name: "Example lamp", count: "1", weight: "", distinction: "", condition: "", holder: "", location: "" },
  ...{ fill: "", amount: "" },
};

interface Choices {
  count?: string;
  weight?: string;
  distinction?: string;
  condition?: string;
  photo?: Photo;
  /** The path of the association whose inventory gets the item. */
  association?: string;
}

export async function addItem(page: Page, name: string, choices: Choices = {}) {
  const { count = "1", weight = "", distinction = "", condition = "Unknown", photo, association = "/" } = choices;
  await page.goto(association);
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

/** Checks which of the generated pictures the browser actually shows. */
export async function expectColour(photo: Locator, colour: "red" | "blue") {
  await expect
    .poll(() =>
      photo.evaluate((image: HTMLImageElement) => {
        const context = new OffscreenCanvas(1, 1).getContext("2d")!;
        context.drawImage(image, 0, 0, 1, 1);
        const [red, , blue] = context.getImageData(0, 0, 1, 1).data;
        return red > 200 && blue < 50 ? "red" : blue > 200 && red < 50 ? "blue" : "neither";
      }),
    )
    .toBe(colour);
}

/** Goes through the identity flow with direct requests and returns the app's answer to the identity. */
export async function signInDirectly(request: APIRequestContext, person: Person, flaw?: Flaw) {
  const start = await request.get("/auth/sign-in", { maxRedirects: 0 });
  const choice = new URL(start.headers().location!);
  choice.searchParams.set("person", person);
  if (flaw) choice.searchParams.set("flaw", flaw);
  return request.get(choice.href);
}

/** The hidden fields of a freshly opened add form, for the person's own inventory or that of the association. */
export const openAddForm = (person: APIRequestContext, association = "") => openForm(person, `${association}/items/new`);

/** The hidden fields of the forms on a freshly opened page. */
export async function openForm(owner: APIRequestContext, path: string) {
  return hiddenFields(await (await owner.get(path)).text());
}

/** The hidden fields of the item's split form, with an entry that splits off one worn piece. */
export async function openSplitForm(owner: APIRequestContext, item: string) {
  return { ...(await openForm(owner, item)), pieces: "1", distinction: "", condition: "worn", fill: "", amount: "" };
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

/** Adds an item with direct requests, to the person's own inventory or that of the association, and returns its path. */
export async function addItemDirectly(
  person: APIRequestContext,
  entry: Parameters<typeof itemEntry>[0],
  photo?: Photo,
  association?: string,
) {
  const fields = { ...(await openAddForm(person, association)), ...itemEntry(entry) };
  const added = await person.post("/items", { multipart: photo ? { ...fields, photo } : fields });
  expect(added.status()).toBe(200);
  return new URL(added.url()).pathname;
}

/** Lends pieces of the item to the person with this code or this name, and returns the path of the loan for its holder. */
export async function lendDirectly(owner: APIRequestContext, item: string, holder: { person: string } | { name: string }, pieces = "1") {
  const opened = await openForm(owner, `${item}/lend`);
  const lent = await owner.post(`${item}/lend`, { form: { ...opened, person: "", name: "", ...holder, pieces } });
  expect(lent.status()).toBe(200);
  expect(new URL(lent.url()).pathname).toBe(item);
  return `/loans/${opened.id}`;
}

/** Makes a kit of the items at these paths, as `addItemDirectly` adds an item. */
export async function addKitDirectly(person: APIRequestContext, name: string, items: string[], association = "") {
  const form = new URLSearchParams({ ...(await openForm(person, `${association}/kits/new`)), name });
  for (const item of items) form.append("items[]", idOf(item));
  const added = await person.post("/kits", { data: form.toString(), headers: { "content-type": "application/x-www-form-urlencoded" } });
  expect(added.status()).toBe(200);
  return new URL(added.url()).pathname;
}

/** The code that a person gives to an administrator to be given access. */
export async function personalCode(person: APIRequestContext) {
  return (await (await person.get("/spaces")).text()).match(/<code>(.*?)<\/code>/)![1];
}

/** Adds an association or a stash as `npm run space:add` does, and returns its path. */
export async function addSpace(app: App, kind: "association" | "stash", name: string, administrator: APIRequestContext) {
  const id = randomUUID();
  alter(app, "d1/miniflare-D1DatabaseObject", spaceStatements(id, kind, name, [await personalCode(administrator)]));
  return `/spaces/${id}`;
}

/** Gives someone access to the space with direct requests. */
export async function giveAccess(
  administrator: APIRequestContext,
  space: string,
  person: APIRequestContext,
  role: "administrator" | "contributor" = "contributor",
) {
  const given = await administrator.post(`${space}/access`, { form: { person: await personalCode(person), role } });
  expect(given.status()).toBe(200);
}

/** What the pages at these paths show the person, to check later that nothing changed. */
export async function recordsOf(person: APIRequestContext, paths: string[]) {
  const read = async (path: string) => {
    const page = await person.get(path);
    expect(page.status(), path).toBe(200);
    // The forms carry new identifiers each time they are opened.
    return [path, (await page.text()).replace(/name="(id|change)" value="[^"]*"/g, "")] as const;
  };
  return Object.fromEntries(await Promise.all(paths.map(read)));
}

/** Records a lender note with direct requests, as `addItemDirectly` adds an item. */
export async function addNoteDirectly(person: APIRequestContext, gear: string, association = "") {
  const opened = await openForm(person, `${association}/notes`);
  const added = await person.post("/notes", { form: { ...opened, lender: "Example lender", gear } });
  expect(added.status()).toBe(200);
  return `/notes/${opened.id}`;
}

/** Lets someone record the deposit of all pieces of the item or the loan at this path, with direct requests. */
export async function permitDirectly(giver: APIRequestContext, gear: string, recorder: APIRequestContext) {
  const path = `/gear/${idOf(gear)}/permission`;
  const page = await (await giver.get(path)).text();
  const pieces = page.match(/name="pieces" value="(\d+)"/)![1];
  const form = { ...hiddenFields(page), person: await personalCode(recorder), pieces };
  const permitted = await giver.post(path, { form });
  expect(permitted.status()).toBe(200);
}

/** The path of the form that records the deposit of gear with this name, as the person finds it at the stash. */
export async function depositForm(recorder: APIRequestContext, stash: string, name: string) {
  const page = await (await recorder.get(`${stash}/deposits/new`)).text();
  const choices = [...page.matchAll(/<a href="([^"]*\/deposits\/new\/[^"]+)">(.*?)<\/a>/gs)];
  return choices.find(([, , text]) => text.includes(name))![1];
}

/** Records a deposit with direct requests and returns its path. */
export async function depositDirectly(recorder: APIRequestContext, stash: string, name: string, pieces = "1", day = "2026-03-05") {
  const path = await depositForm(recorder, stash, name);
  const recorded = await recorder.post(path, { form: { ...(await openForm(recorder, path)), pieces, day } });
  expect(recorded.status()).toBe(200);
  return new URL(recorded.url()).pathname;
}

/** Lets someone take the supplies of the deposit at this path, as `npm run supply:permit` does. */
export async function permitTaking(app: App, deposit: string, taker: APIRequestContext) {
  alter(app, "d1/miniflare-D1DatabaseObject", permitStatement(idOf(deposit), await personalCode(taker)));
}

/**
 * A stash of Dia's to which Cy contributes, with the paths of its deposits and of the items with Ada's and Bo's canisters. Ada
 * left two full canisters in March and one in June. Bo left a partly used one with an estimate and spoiled tea before that.
 */
export async function stockStash(app: App, { ada, bo, cy, dia }: People) {
  const stash = await addSpace(app, "stash", "Example Stash", dia);
  await giveAccess(dia, stash, cy);
  const leave = async (owner: APIRequestContext, item: string, name: string, pieces: string, day: string) => {
    await permitDirectly(owner, item, dia);
    return depositDirectly(dia, stash, name, pieces, day);
  };
  const full = { name: "Example canister", count: "3", condition: "good", fill: "full", amount: "230" };
  const canisters = await addItemDirectly(ada, full, redPhoto);
  const older = await leave(ada, canisters, "Example canister", "2", "2026-03-05");
  const newer = await leave(ada, canisters, "Example canister", "1", "2026-06-10");
  const partial = { ...full, count: "1", fill: "partial", amount: "100", estimated: "on" };
  const bosItem = await addItemDirectly(bo, partial);
  const bos = await leave(bo, bosItem, "Example canister", "1", "2026-02-01");
  const tea = await leave(bo, await addItemDirectly(bo, { name: "Example tea", condition: "spoiled", fill: "full" }), "Example tea", "1", "2026-01-15");
  return { stash, canisters, older, newer, bosItem, bos, tea };
}

/** Takes pieces of a deposit with direct requests, and returns the path of the loan if the taker does not own them. */
export async function withdrawDirectly(taker: APIRequestContext, deposit: string, pieces = "1") {
  const opened = await openForm(taker, deposit);
  const taken = await taker.post(`${deposit}/withdraw`, { form: { ...opened, pieces } });
  expect(taken.status()).toBe(200);
  return `/loans/${opened.id}`;
}

/** Uploads the list with direct requests and returns the answer, which is the preview unless the list was refused. */
export async function upload(person: APIRequestContext, inventory: string, list: string | Buffer) {
  const file = { name: "list.csv", mimeType: "text/csv", buffer: Buffer.from(list) };
  return person.post("/imports", { multipart: { ...(await openForm(person, `${inventory}/imports/new`)), list: file } });
}

/** Imports the list with direct requests as it is, without a choice, and returns what its preview showed. */
export async function importDirectly(person: APIRequestContext, inventory: string, list: string) {
  const preview = await upload(person, inventory, list);
  const shown = await preview.text();
  const applied = await person.post(new URL(preview.url()).pathname, { form: hiddenFields(shown) });
  expect(applied.status()).toBe(200);
  return shown;
}
