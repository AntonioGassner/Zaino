import { flaws } from "./support/provider.ts";
import { addItemDirectly, expect, openAddForm, signInDirectly, test } from "./support/test.ts";

for (const flaw of flaws) {
  test(`an identity for Ada with an invalid ${flaw} signs nobody in`, async ({ request }) => {
    const refusal = await signInDirectly(request, "Ada", flaw);

    expect(refusal.status()).toBe(403);
    expect(await refusal.text()).toContain("Sign-in did not work");
    expect(await (await request.get("/")).text()).not.toContain("Ada");
  });
}

test("a sign-in the visitor did not start signs nobody in", async ({ request, playwright, app }) => {
  const ada = await playwright.request.newContext({ baseURL: app.url });
  const start = await ada.get("/auth/sign-in", { maxRedirects: 0 });
  const choice = await ada.get(`${start.headers().location}&person=Ada`, { maxRedirects: 0 });
  const adasCallback = choice.headers().location!;

  expect((await request.get(adasCallback)).status()).toBe(403);
  await request.get("/auth/sign-in", { maxRedirects: 0 });
  expect((await request.get(adasCallback)).status()).toBe(403);
  expect(await (await request.get("/")).text()).not.toContain("Ada");
  await ada.dispose();
});

test("Bo sees his own inventory and cannot read or change Ada's lamp", async ({ ada, bo }) => {
  const lamp = await addItemDirectly(ada, "Example lamp", "100");
  await addItemDirectly(bo, "Example pot", "300");

  const inventory = await (await bo.get("/")).text();
  expect(inventory).toContain("Bo&#39;s inventory");
  expect(inventory).toContain("Example pot");
  expect(inventory).not.toContain("Example lamp");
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
    await request.post(lamp, { headers, form }),
    await request.post("/items", { headers, form }),
  ];

  for (const refusal of refusals) {
    expect(refusal.status()).toBe(401);
    expect(await refusal.text()).not.toMatch(/Ada|Example lamp/);
  }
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
  const lamp = await addItemDirectly(ada, "Example lamp");
  const refusedSignIn = await signInDirectly(request, "Ada", "signature");
  await bo.post(lamp, { form: { name: "Bo's attempt", weight: "" } });
  await ada.post(lamp, { form: { name: "Ada's mistake", weight: "none" } });
  await request.post("/items", { headers: { origin: app.url, cookie: "__Host-session=guess" }, form: { name: "Visitor's attempt" } });

  await expect.poll(app.log).toContain("Sign-in refused: OAUTH_");
  await expect.poll(app.log).toContain("401 Unauthorized");
  const { cookies } = await ada.storageState();
  const secrets = [
    ...cookies.map(({ value }) => value),
    ...new URL(refusedSignIn.url()).searchParams.values(),
    "disposable-local-secret",
    "guess",
    "Example lamp",
    "attempt",
    "mistake",
    "Ada",
  ];
  expect(secrets).toHaveLength(9);
  for (const secret of secrets) expect(app.log()).not.toContain(secret);
});

test("the local app offers no way to its database around sign-in", async ({ request }) => {
  const databases = await request.get("/cdn-cgi/local/explorer/api/d1/database");

  expect(databases.status()).toBe(404);
});
