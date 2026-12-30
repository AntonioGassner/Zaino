import type { APIResponse } from "@playwright/test";
import { exampleSettings, flaws } from "./support/provider.ts";
import { addItemDirectly, bluePhoto, expect, openAddForm, redPhoto, signInDirectly, test } from "./support/test.ts";

/** A refusal must not repeat the callback's code and state, the app's secret or whose identity it was. */
async function expectBareRefusal(refusal: APIResponse) {
  expect(refusal.status()).toBe(403);
  const text = await refusal.text();
  expect(text).toContain("Sign-in did not work");
  const sent = [...new URL(refusal.url()).searchParams.values()];
  expect(sent).toHaveLength(2);
  for (const secret of [...sent, exampleSettings.OIDC_CLIENT_SECRET, "Ada"]) expect(text).not.toContain(secret);
}

for (const flaw of flaws) {
  test(`an identity for Ada with an invalid ${flaw} signs nobody in`, async ({ request }) => {
    await expectBareRefusal(await signInDirectly(request, "Ada", flaw));

    expect(await (await request.get("/")).text()).not.toContain("Ada");
  });
}

test("a sign-in the visitor did not start signs nobody in", async ({ request, playwright, app }) => {
  const ada = await playwright.request.newContext({ baseURL: app.url });
  const start = await ada.get("/auth/sign-in", { maxRedirects: 0 });
  const choice = await ada.get(`${start.headers().location}&person=Ada`, { maxRedirects: 0 });
  const adasCallback = choice.headers().location!;

  await expectBareRefusal(await request.get(adasCallback));
  await request.get("/auth/sign-in", { maxRedirects: 0 });
  await expectBareRefusal(await request.get(adasCallback));
  expect(await (await request.get("/")).text()).not.toContain("Ada");
  await ada.dispose();
});

test("the disposable provider signs nobody in when the app is opened from another computer", async ({ request }) => {
  const headers = { host: "zaino.example", cookie: "__Host-sign-in=state.nonce.verifier" };

  for (const path of ["/auth/sign-in", "/auth/callback?code=code&state=state"]) {
    expect((await request.get(path, { headers, maxRedirects: 0 })).status()).toBe(403);
  }
});

test("Bo sees his own inventory and cannot read or change Ada's lamp", async ({ ada, bo }) => {
  const lamp = await addItemDirectly(ada, "Example lamp", "100");
  await addItemDirectly(bo, "Example pot", "300");

  const inventory = await (await bo.get("/")).text();
  expect(inventory).toContain("Bo&#39;s inventory");
  expect(inventory).toContain("Example pot");
  expect(inventory).not.toContain("Example lamp");
  const withoutPhoto = await (await bo.get("/items/without-photo")).text();
  expect(withoutPhoto).toContain("Example pot");
  expect(withoutPhoto).not.toContain("Example lamp");
  const read = await bo.get(lamp);
  expect(read.status()).toBe(404);
  expect(await read.text()).not.toMatch(/Ada|Example lamp|100/);
  const change = await bo.post(lamp, { form: { name: "Taken", weight: "1", owner: "Ada" } });
  expect(change.status()).toBe(404);
  expect(await change.text()).not.toMatch(/Ada|Example lamp|100/);

  expect(await (await ada.get(lamp)).text()).toMatch(/Example lamp.*Ada.*100 g/s);
});

test("a signed-out visitor cannot read or change an inventory", async ({ ada, request, app }) => {
  const lamp = await addItemDirectly(ada, "Example lamp");
  const headers = { origin: app.url, cookie: "__Host-session=guess", "x-user": "Ada" };
  const form = { name: "Taken", weight: "", owner: "Ada" };

  const refusals = [
    await request.get(lamp, { headers }),
    await request.get("/items/new", { headers }),
    await request.get("/items/without-photo", { headers }),
    await request.post(lamp, { headers, form }),
    await request.post("/items", { headers, form }),
  ];

  for (const refusal of refusals) {
    expect(refusal.status()).toBe(401);
    expect(await refusal.text()).not.toMatch(/Ada|Example lamp/);
  }
  const start = await (await request.get("/?person=Ada&owner=Ada", { headers })).text();
  expect(start).toContain("Sign in with Google");
  expect(start).not.toMatch(/Ada|Example lamp/);
  const inventory = await (await ada.get("/")).text();
  expect(inventory).toContain("Example lamp");
  expect(inventory).not.toContain("Taken");
});

test("a supplied identity does not make Bo act as Ada", async ({ ada, bo }) => {
  await addItemDirectly(ada, "Example lamp");
  const claims = { person: "Ada", owner_id: "Ada", name: "Bo's pot", weight: "" };

  await bo.post("/items?person=Ada&owner=Ada", {
    form: { ...(await openAddForm(bo)), ...claims },
    headers: { "x-user": "Ada" },
  });

  expect(await (await bo.get("/?person=Ada")).text()).toMatch(/Bo&#39;s inventory.*Bo&#39;s pot/s);
  expect(await (await ada.get("/")).text()).not.toContain("Bo&#39;s pot");
});

test("an add form that Ada opened saves nothing once Bo is signed in", async ({ ada, bo }) => {
  const adasForm = { ...(await openAddForm(ada)), name: "Example lamp", weight: "100" };

  const answer = await bo.post("/items", { form: adasForm });

  expect(answer.status()).toBe(409);
  expect(await answer.text()).not.toMatch(/Ada|Example lamp|100/);
  for (const person of [ada, bo]) expect(await (await person.get("/")).text()).toContain("No items yet");
});

test("sending one add form twice adds one item", async ({ ada }) => {
  const form = { ...(await openAddForm(ada)), name: "Example lamp", weight: "100" };

  const answers = [await ada.post("/items", { form }), await ada.post("/items", { form })];

  for (const answer of answers) expect(await answer.text()).toContain("Example lamp");
  expect(await (await ada.get("/")).text()).toContain("100 g known, 0 weights missing");
});

test("Bo cannot reuse the identifier of Ada's lamp for his own item", async ({ ada, bo }) => {
  const lamp = await addItemDirectly(ada, "Example lamp", "100");
  const form = { ...(await openAddForm(bo)), id: lamp.replace("/items/", ""), name: "Taken", weight: "1" };

  expect((await bo.post("/items", { form })).status()).toBe(404);

  expect(await (await ada.get(lamp)).text()).toMatch(/Example lamp.*Ada.*100 g/s);
  expect(await (await bo.get("/")).text()).toContain("No items yet");
});

test("a refused sign-in says that whoever was signed in still is", async ({ ada }) => {
  const refusal = await (await signInDirectly(ada, "Bo", "signature")).text();

  expect(refusal).toContain("Anyone already signed in on this device still is.");
  expect(refusal).not.toContain("Nobody was signed in");
  expect(refusal).toContain('<a href="/">Inventory</a>');
  expect(await (await ada.get("/")).text()).toContain("Ada&#39;s inventory");
});

test("the item forms ask the browser not to remember what was typed", async ({ ada }) => {
  for (const path of [await addItemDirectly(ada, "Example lamp"), "/items/new"]) {
    expect(await (await ada.get(path)).text()).toMatch(/<form[^>]* autocomplete="off"/);
  }
});

test("another website cannot change Ada's lamp through her browser", async ({ ada }) => {
  const lamp = await addItemDirectly(ada, "Example lamp");

  const change = await ada.post(lamp, { form: { name: "Taken", weight: "" }, headers: { origin: "https://example.com" } });

  expect(change.status()).toBe(403);
  expect(await (await ada.get(lamp)).text()).toContain("Example lamp");
});

test("an item without a name or with an impossible weight is not saved", async ({ ada }) => {
  const lamp = await addItemDirectly(ada, "Example lamp", "100");
  const mistakes: Record<string, string>[] = [
    { name: " ", weight: "100" },
    { name: "x".repeat(201), weight: "100" },
    { name: "Example lamp", weight: "0" },
    { name: "Example lamp", weight: "-5" },
    { name: "Example lamp", weight: "1.5" },
    { name: "Example lamp", weight: "10000000" },
    { name: "Example lamp" },
  ];

  for (const form of mistakes) {
    expect((await ada.post(lamp, { form })).status()).toBe(400);
    expect((await ada.post("/items", { form: { ...(await openAddForm(ada)), ...form } })).status()).toBe(400);
  }

  expect(await (await ada.get("/")).text()).toContain("100 g known, 0 weights missing");
});

test("failed sign-ins and rejected requests put no credentials or private content in the log", async ({
  ada,
  bo,
  request,
  app,
}) => {
  const lamp = await addItemDirectly(ada, "Example lamp", "", redPhoto);
  const earlier = app.log().length;
  const log = () => app.log().slice(earlier);
  await bo.post(lamp, { multipart: { name: "Bo's attempt", weight: "", photo: bluePhoto } });
  await ada.post(lamp, { form: { name: "Ada's mistake", weight: "none" } });
  await ada.post(lamp, { multipart: { name: "Ada's mistake", weight: "", photo: { ...bluePhoto, buffer: Buffer.from("not an image") } } });
  await request.post("/items", { headers: { origin: app.url, cookie: "__Host-session=guess" }, form: { name: "Visitor's attempt" } });
  const refusedSignIn = await signInDirectly(request, "Ada", "signature");

  // The last request's output on both of Wrangler's streams shows that everything before it has arrived.
  await expect.poll(log).toContain("Sign-in refused: OAUTH_");
  await expect.poll(log).toContain("GET /auth/callback 403 Forbidden");
  const { cookies } = await ada.storageState();
  const secrets = [
    ...cookies.map(({ value }) => value),
    ...new URL(refusedSignIn.url()).searchParams.values(),
    exampleSettings.OIDC_CLIENT_SECRET,
    "guess",
    "Example lamp",
    bluePhoto.name,
    "attempt",
    "mistake",
    "Ada",
  ];
  expect(secrets).toHaveLength(10);
  for (const secret of secrets) expect(log()).not.toContain(secret);
});

test("the local app offers no way to its database around sign-in", async ({ request }) => {
  const databases = await request.get("/cdn-cgi/local/explorer/api/d1/database");

  expect(databases.status()).toBe(404);
});

test("nothing that Ada's browser receives opens her photo around sign-in", async ({ ada, request }) => {
  const lamp = await addItemDirectly(ada, "Example lamp", "", redPhoto);
  const received: string[] = [];
  for (const path of ["/", lamp, `${lamp}/photo`]) {
    const answer = await ada.get(path);
    received.push(JSON.stringify(answer.headers()), await answer.text());
  }
  const identifiers = new Set(received.join().match(/[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}/g));
  expect(identifiers.size).toBe(2); // Ada and her lamp

  // Wrangler serves local objects here to anyone who knows their key.
  for (const key of ["", ...identifiers]) {
    expect((await request.get(`/cdn-cgi/local/r2/public/zaino-photos/${key}`)).status()).toBe(404);
  }
});
