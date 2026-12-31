import { cpSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { alter, initialize, startApp, temporaryState } from "./support/app.ts";
import { addItemDirectly, expect, hiddenFields, itemEntry, redPhoto, signInDirectly, testWithoutApp as test } from "./support/test.ts";

test("Ada reopens the same inventory after the app restarts", async ({ provider, playwright }) => {
  using state = temporaryState();
  initialize(state.path);
  let lamp: string;
  {
    await using app = await startApp(state.path, provider);
    const ada = await playwright.request.newContext({ baseURL: app.url, extraHTTPHeaders: { origin: app.url } });
    await signInDirectly(ada, "Ada");
    lamp = await addItemDirectly(ada, { name: "Example lamp" }, redPhoto);
  }

  await using app = await startApp(state.path, provider);
  const ada = await playwright.request.newContext({ baseURL: app.url });
  const inventory = await signInDirectly(ada, "Ada");

  expect(await inventory.text()).toMatch(/Ada&#39;s inventory.*0 g known, 1 weight missing.*Example lamp/s);
  expect(await (await ada.get(lamp)).text()).toMatch(/Example lamp.*Ada.*Unknown weight/s);
  expect(await (await ada.get(`${lamp}/photo`)).body()).toEqual(redPhoto.buffer);
});

/** Creates the database as it was before the first of the migrations that match. */
function initializeOlder(state: string, later: RegExp) {
  const older = join(state, "older");
  cpSync("migrations", join(older, "migrations"), { recursive: true, filter: (path) => !later.test(path) });
  const database = { binding: "DB", database_name: "zaino", database_id: "local-only" };
  writeFileSync(join(older, "wrangler.json"), JSON.stringify({ name: "zaino", d1_databases: [database] }));
  initialize(state, "--config", join(older, "wrangler.json"));
}

test("npm run db:init keeps the records from before associations existed", async ({ provider, playwright }) => {
  using state = temporaryState();
  initializeOlder(state.path, /000[5-9]|00[1-9]\d/);
  alter(
    { state: state.path },
    "d1/miniflare-D1DatabaseObject",
    `INSERT INTO people VALUES ('ada', '${provider.issuer}', '${provider.subjectOf("Ada")}', 'Ada');
     INSERT INTO items (id, owner_id, name, weight_grams, photo_key, count, distinction, condition, holder_id, location,
       last_checked_at, last_change)
     VALUES ('rope', 'ada', 'Example rope', 3600, 'photo', 2, '60 m', 'good', 'ada', 'Example shed',
       unixepoch('2026-03-05 12:00'), 'rope-form');
     INSERT INTO kits VALUES ('kit', 'ada', 'Example kit', 'kit-form');
     INSERT INTO kit_items VALUES ('kit', 'rope');`,
  );

  initialize(state.path);

  await using app = await startApp(state.path, provider);
  const ada = await playwright.request.newContext({ baseURL: app.url });
  await signInDirectly(ada, "Ada");
  const rope = await (await ada.get("/items/rope")).text();
  const facts = [...rope.matchAll(/<dt>(.*?)<\/dt><dd>(.*?)<\/dd>/g)].map(([, name, value]) => [name, value]);
  expect(Object.fromEntries(facts)).toEqual({
    Owner: "Ada",
    "Last recorded holder": "Ada",
    Location: "Example shed",
    Condition: "Good",
    Availability: "Available",
    "Last checked": expect.stringContaining("2026-03-05"),
    "Sets it apart": "60 m",
    Count: "2",
    Weight: "3600 g each, 7200 g together",
  });
  expect(rope).toContain('<img class="photo"');
  expect(hiddenFields(rope).seen).toBe("rope-form");
  const kit = await (await ada.get("/kits/kit")).text();
  expect(kit).toMatch(/Example kit.*<ul.*Example rope.*<\/ul>/s);
  expect(hiddenFields(kit).seen).toBe("kit-form");
  await ada.dispose();
});

test("npm run db:init keeps who has how many pieces, and loans from before that end as they would have", async ({ provider, playwright }) => {
  using state = temporaryState();
  initializeOlder(state.path, /001[3-9]|00[2-9]\d/);
  alter(
    { state: state.path },
    "d1/miniflare-D1DatabaseObject",
    `INSERT INTO people VALUES ('ada', '${provider.issuer}', '${provider.subjectOf("Ada")}', 'Ada');
     INSERT INTO spaces VALUES ('ada', 'personal', NULL), ('club', 'association', 'Example Club'), ('stash', 'stash', 'Example Stash');
     INSERT INTO access VALUES ('ada', 'ada', 'owner'), ('ada', 'club', 'administrator'), ('ada', 'stash', 'administrator');
     INSERT INTO items (id, owner_id, name, count, condition, holder_id, location, last_change)
     VALUES ('known', 'ada', 'Example sling', 5, 'good', 'ada', 'Example shed', 'known-form'),
       ('unknown', 'ada', 'Example peg', 5, 'good', NULL, 'Example shed', ''),
       ('away', 'ada', 'Example stove', 1, 'good', NULL, 'Example shed', ''),
       ('stored', 'ada', 'Example rope', 2, 'good', 'ada', 'Example shed', ''),
       ('lent', 'ada', 'Example lamp', 2, 'good', 'ada', 'Example shed', ''),
       ('left', 'ada', 'Example tarp', 1, 'good', 'ada', 'Example shed', ''),
       ('clubs', 'club', 'Example drill', 2, 'good', NULL, 'Example shed', '');
     INSERT INTO loans (id, item_id, count, holder_name)
     VALUES ('known-loan', 'known', 1, 'Fay'), ('unknown-loan', 'unknown', 1, 'Fay'), ('away-loan', 'away', 1, 'Fay'), ('lent-loan', 'lent', 2, 'Fay'), ('clubs-loan', 'clubs', 2, 'Fay');
     INSERT INTO deposits (id, item_id, stash_id, count, depositor_id, recorder_id, deposited_on, last_holder_id)
     VALUES ('known-deposit', 'known', 'stash', 1, 'ada', 'ada', '2026-03-05', 'ada'),
       ('unknown-deposit', 'unknown', 'stash', 1, 'ada', 'ada', '2026-03-05', NULL),
       ('stored-deposit', 'stored', 'stash', 2, 'ada', 'ada', '2026-03-05', 'ada'),
       ('left-deposit', 'left', 'stash', 1, 'ada', 'ada', '2026-03-05', NULL);
     UPDATE deposits SET last_holder_name = 'Fay' WHERE id = 'left-deposit';`,
  );

  initialize(state.path);

  await using app = await startApp(state.path, provider);
  const ada = await playwright.request.newContext({ baseURL: app.url, extraHTTPHeaders: { origin: app.url } });
  await signInDirectly(ada, "Ada");
  const shown = async (item: string) => {
    const page = await (await ada.get(`/items/${item}`)).text();
    return ["Last recorded holder", "Count"].map((fact) => page.match(new RegExp(`<dt>${fact}</dt><dd>(.*?)</dd>`))![1]);
  };
  expect(await shown("known")).toEqual(["Ada: 3, Fay: 1, Ada until stored: 1", "5, 3 on hand, 1 lent and 1 stored"]);
  expect(await shown("unknown")).toEqual(["Unknown: 4, Fay: 1", "5, 3 on hand, 1 lent and 1 stored"]);
  expect(await shown("away")).toEqual(["Fay", "1, 0 on hand and 1 lent"]);
  expect(await shown("stored")).toEqual(["Ada until stored", "2, 0 on hand and 2 stored"]);
  expect(await shown("clubs")).toEqual(["Fay", "2, 0 on hand and 2 lent"]);

  // While all pieces are away, only the loan or the deposit still tells that Ada had them.
  for (const [item, name, count] of [["lent", "Example lamp", "3"], ["left", "Example tarp", "2"]]) {
    const form = { ...hiddenFields(await (await ada.get(`/items/${item}`)).text()), ...itemEntry({ name, count, holder: "kept" }) };
    expect((await ada.post(`/items/${item}`, { form })).status()).toBe(200);
  }
  expect(await shown("lent")).toEqual(["Ada: 1, Fay: 2", "3, 1 on hand and 2 lent"]);
  expect(await shown("left")).toEqual(["Ada: 1, Fay until stored: 1", "2, 1 on hand and 1 stored"]);

  for (const item of ["known", "unknown", "away", "lent", "clubs"]) {
    const returned = await ada.post(`/items/${item}/loans/${item}-loan/return`, { form: { seen: "", change: crypto.randomUUID() } });
    expect(returned.status()).toBe(200);
  }
  expect(await shown("known")).toEqual(["Ada: 4, Ada until stored: 1", "5, 4 on hand and 1 stored"]);
  expect(await shown("unknown")).toEqual(["Unknown", "5, 4 on hand and 1 stored"]);
  expect(await shown("away")).toEqual(["Ada", "1"]);
  expect(await shown("lent")).toEqual(["Ada", "3"]);
  expect(await shown("clubs")).toEqual(["Unknown", "2"]);
  await ada.dispose();
});

test("without turning on test mode a fixture identity cannot sign in", async ({ provider, request }) => {
  using state = temporaryState();
  await using app = await startApp(state.path, provider, { FIXTURE_SIGN_IN: undefined });

  const start = await request.get(`${app.url}/auth/sign-in`, { maxRedirects: 0 });
  const callback = await request.get(`${app.url}/auth/callback?code=adas-code&state=ada`, {
    headers: { cookie: "__Host-sign-in=ada.ada.ada" },
  });

  for (const refusal of [start, callback]) {
    expect(refusal.status()).toBe(403);
    expect(await refusal.text()).toContain("Sign-in did not work");
    expect(await refusal.text()).not.toMatch(/adas-code|disposable-local-secret|fixture/);
  }
  await expect.poll(app.log).toContain("Sign-in refused: fixture sign-in is off");
});

test("an unexpected failure is logged by cause and hides everything else", async ({ provider, playwright }) => {
  using state = temporaryState();
  await using app = await startApp(state.path, provider);
  const visitor = await playwright.request.newContext({ baseURL: app.url });

  const failure = await signInDirectly(visitor, "Ada");

  expect(failure.status()).toBe(500);
  expect(await failure.text()).toContain("Something went wrong");
  expect(await failure.text()).not.toMatch(/D1_ERROR|Ada/);
  await expect.poll(app.log).toContain("D1_ERROR: no such table");
  expect(app.log()).not.toContain(new URL(failure.url()).searchParams.get("code"));
});

for (const [problem, changes, cause] of [
  ["is not running", { OIDC_ISSUER: "http://localhost:1" }, "Cannot use the identity provider"],
  ["has no client ID", { OIDC_CLIENT_ID: undefined }, '"clientId" must be'],
] as const) {
  test(`a provider that ${problem} is reported as a failure with its cause, not as a refused identity`, async ({
    provider,
    request,
  }) => {
    using state = temporaryState();
    await using app = await startApp(state.path, provider, changes);

    const failure = await request.get(`${app.url}/auth/sign-in`);

    expect(failure.status()).toBe(500);
    expect(await failure.text()).not.toMatch(/identity provider|clientId/);
    await expect.poll(app.log).toContain(cause);
    expect(app.log()).not.toContain("Sign-in refused");
  });
}
