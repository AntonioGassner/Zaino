import type { APIResponse } from "@playwright/test";
import { createHash } from "node:crypto";
import { agentKey } from "./support/agent.ts";
import { readRows } from "./support/app.ts";
import { exampleSettings, flaws } from "./support/provider.ts";
import {
  addItemDirectly,
  addKitDirectly,
  addSpace,
  bluePhoto,
  expect,
  idOf,
  itemEntry,
  openAddForm,
  openForm,
  openSplitForm,
  personalCode,
  recordsOf,
  redPhoto,
  signedOut,
  signInDirectly,
  test,
} from "./support/test.ts";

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
  const lamp = await addItemDirectly(ada, { name: "Example lamp", weight: "100" });
  await addItemDirectly(bo, { name: "Example pot", weight: "300" });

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
  const change = await bo.post(lamp, { form: { ...(await openForm(ada, lamp)), ...itemEntry({ name: "Taken", weight: "1" }), owner: "Ada" } });
  expect(change.status()).toBe(404);
  expect(await change.text()).not.toMatch(/Ada|Example lamp|100/);

  expect(await (await ada.get(lamp)).text()).toMatch(/Example lamp.*Ada.*100 g/s);
});

test("a signed-out visitor cannot read or change an inventory", async ({ ada, request, app }) => {
  const lamp = await addItemDirectly(ada, { name: "Example lamp" });
  const headers = { ...signedOut(app).headers, "x-user": "Ada" };
  const form = { ...(await openForm(ada, lamp)), ...itemEntry({ name: "Taken" }), owner: "Ada" };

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

test("Bo and a signed-out visitor cannot use Ada's kits, split her count or confirm a sighting", async ({ ada, bo, request, app }) => {
  const sling = await addItemDirectly(ada, { name: "Example sling", count: "3", weight: "50", location: "Example shed" });
  const lamp = await addItemDirectly(ada, { name: "Example lamp" });
  const kit = await addKitDirectly(ada, "Example kit", [sling]);
  const split = await openSplitForm(ada, sling);
  const newKit = { ...(await openForm(ada, "/kits/new")), name: "Taken" };
  const change = { ...(await openForm(ada, kit)), name: "Taken", "items[]": idOf(lamp) };
  const before = await recordsOf(ada, ["/", "/kits", kit, sling, lamp]);

  for (const [visitor, options, status] of [[bo, {}, 404], [request, signedOut(app), 401]] as const) {
    for (const refusal of [
      await visitor.get(kit, options),
      await visitor.post(kit, { ...options, form: change }),
      await visitor.post(`${sling}/split`, { ...options, form: split }),
      await visitor.post(`${sling}/sighting`, options),
    ]) {
      expect(refusal.status()).toBe(status);
      expect(await refusal.text()).not.toMatch(/Ada|Example/);
    }
  }
  for (const path of ["/kits", "/kits/new"]) {
    expect((await request.get(path, signedOut(app))).status()).toBe(401);
    const bosOwn = await bo.get(path);
    expect(bosOwn.status()).toBe(200);
    expect(await bosOwn.text()).not.toMatch(/Ada|Example/);
  }
  expect((await request.post("/kits", { ...signedOut(app), form: newKit })).status()).toBe(401);
  expect((await bo.post("/kits", { form: newKit })).status()).toBe(409);
  expect(await recordsOf(ada, Object.keys(before))).toEqual(before);
});

test("Bo cannot reach Ada's records by reusing their identifiers for his own", async ({ ada, bo }) => {
  const lamp = await addItemDirectly(ada, { name: "Example lamp", weight: "100" });
  const kit = await addKitDirectly(ada, "Example kit", [lamp]);
  const pots = await addItemDirectly(bo, { name: "Example pot", count: "2" });
  const potId = idOf(pots);

  const split = { ...(await openSplitForm(bo, pots)), id: idOf(lamp) };
  expect((await bo.post(`${pots}/split`, { form: split })).status()).toBe(409);
  const taken = { ...(await openForm(bo, "/kits/new")), id: kit.replace("/kits/", ""), name: "Taken", "items[]": potId };
  expect((await bo.post("/kits", { form: taken })).status()).toBe(404);

  expect(await (await ada.get(lamp)).text()).toMatch(/Example lamp.*Ada.*100 g/s);
  const adasKit = await (await ada.get(kit)).text();
  expect(adasKit).toMatch(/Example kit.*100 g known.*Example lamp/s);
  expect(adasKit).not.toMatch(/Taken|Example pot/);
  expect(await (await bo.get(pots)).text()).toContain("<dt>Count</dt><dd>2</dd>");
});

test("a supplied identity does not make Bo act as Ada", async ({ ada, bo }) => {
  await addItemDirectly(ada, { name: "Example lamp" });
  const claims = { person: "Ada", owner_id: "Ada", ...itemEntry({ name: "Bo's pot" }) };

  await bo.post("/items?person=Ada&owner=Ada", {
    form: { ...(await openAddForm(bo)), ...claims },
    headers: { "x-user": "Ada" },
  });

  expect(await (await bo.get("/?person=Ada")).text()).toMatch(/Bo&#39;s inventory.*Bo&#39;s pot/s);
  expect(await (await ada.get("/")).text()).not.toContain("Bo&#39;s pot");
});

test("an add form that Ada opened saves nothing once Bo is signed in", async ({ ada, bo }) => {
  const adasForm = { ...(await openAddForm(ada)), ...itemEntry({ weight: "100" }) };

  const answer = await bo.post("/items", { form: adasForm });

  expect(answer.status()).toBe(409);
  expect(await answer.text()).not.toMatch(/Ada|Example lamp|100/);
  for (const person of [ada, bo]) expect(await (await person.get("/")).text()).toContain("No items yet");
});

test("sending one add form twice adds one item", async ({ ada }) => {
  const form = { ...(await openAddForm(ada)), ...itemEntry({ weight: "100" }) };

  const answers = [await ada.post("/items", { form }), await ada.post("/items", { form })];

  for (const answer of answers) expect(await answer.text()).toContain("Example lamp");
  expect(await (await ada.get("/")).text()).toContain("100 g known, 0 weights missing");
});

test("Bo cannot reuse the identifier of Ada's lamp for his own item", async ({ ada, bo }) => {
  const lamp = await addItemDirectly(ada, { name: "Example lamp", weight: "100" });
  const form = { ...(await openAddForm(bo)), id: idOf(lamp), ...itemEntry({ name: "Taken", weight: "1" }) };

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
  for (const path of [await addItemDirectly(ada, { name: "Example lamp" }), "/items/new"]) {
    expect(await (await ada.get(path)).text()).toMatch(/<form[^>]* autocomplete="off"/);
  }
});

test("another website cannot change Ada's lamp through her browser", async ({ ada }) => {
  const lamp = await addItemDirectly(ada, { name: "Example lamp" });
  const form = { ...(await openForm(ada, lamp)), ...itemEntry({ name: "Taken" }) };

  const change = await ada.post(lamp, { form, headers: { origin: "https://example.com" } });

  expect(change.status()).toBe(403);
  expect(await (await ada.get(lamp)).text()).toContain("Example lamp");
});

test("an item with a missing or impossible entry is not saved", async ({ ada }) => {
  const lamp = await addItemDirectly(ada, { name: "Example lamp", weight: "100" });
  const mistakes = [
    { name: " " },
    { name: "x".repeat(201) },
    { weight: "0" },
    { weight: "-5" },
    { weight: "1.5" },
    { weight: "10000000" },
    { count: "" },
    { count: "0" },
    { count: "1.5" },
    { count: "10000" },
  ];

  const incomplete = Object.keys(itemEntry()).map((field) => {
    const { [field]: _, ...rest } = itemEntry() as Record<string, string>;
    return rest;
  });
  const opened = { ...(await openAddForm(ada)), ...(await openForm(ada, lamp)) };
  for (const mistake of [...mistakes.map(itemEntry), ...incomplete]) {
    const form = { ...opened, ...mistake };
    for (const path of [lamp, "/items"]) expect((await ada.post(path, { form })).status()).toBe(400);
  }

  expect(await (await ada.get("/")).text()).toContain("100 g known, 0 weights missing");
});

test("failed sign-ins and rejected requests put no credentials or private content in the log", async ({
  ada,
  bo,
  request,
  app,
}) => {
  const lamp = await addItemDirectly(ada, { name: "Example lamp" }, redPhoto);
  const earlier = app.log().length;
  const log = () => app.log().slice(earlier);
  await bo.post(lamp, { multipart: { ...itemEntry({ name: "Bo's attempt" }), photo: bluePhoto } });
  await ada.post(lamp, { form: itemEntry({ name: "Ada's mistake", weight: "none" }) });
  await ada.post(lamp, { multipart: { ...itemEntry({ name: "Ada's mistake" }), photo: { ...bluePhoto, buffer: Buffer.from("not an image") } } });
  await request.post("/items", { ...signedOut(app), form: itemEntry({ name: "Visitor's attempt" }) });
  await ada.post(lamp, { form: itemEntry({ name: "Ada's mistake", location: "Example shed", condition: "lost" }) });
  await ada.post(`${lamp}/split`, { form: { pieces: "none", distinction: "Ada's mistake" } });
  await ada.post("/kits", { form: { ...(await openForm(ada, "/kits/new")), name: "Ada's mistake", "items[]": "guess" } });
  await ada.post(`${lamp}/lend`, { form: { ...(await openForm(ada, `${lamp}/lend`)), pieces: "1", person: "guess", name: "" } });
  await ada.post("/borrowed", { form: { ...(await openForm(ada, "/borrowed")), name: "Ada's mistake", count: "none", lender: "Ada's mistake" } });
  const club = await addSpace(app, "association", "Example Club", ada);
  await ada.post(`${club}/access`, { form: { person: "guess", role: "contributor" } });
  await ada.post(`${club}/access/revoke`, { form: { person: await personalCode(ada) } });
  await ada.post("/notes", { form: { ...(await openForm(ada, "/notes")), lender: "Ada's mistake" } });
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
    "Example shed",
    "Example Club",
    await personalCode(ada),
    bluePhoto.name,
    "attempt",
    "mistake",
    "Ada",
  ];
  expect(secrets).toHaveLength(13);
  for (const secret of secrets) expect(log()).not.toContain(secret);
});

test("the local app offers no way to its database around sign-in", async ({ request }) => {
  const databases = await request.get("/cdn-cgi/local/explorer/api/d1/database");

  expect(databases.status()).toBe(404);
});

test("sign-ins and agent keys are stored only as hashes, and scripts cannot read the cookie of a sign-in", async ({ app, ada }) => {
  const key = await agentKey(ada);
  const cookie = (await ada.storageState()).cookies.find(({ name }) => name === "__Host-session")!;
  expect(cookie).toMatchObject({ httpOnly: true, secure: true, sameSite: "Lax", path: "/" });
  const rows = JSON.stringify([readRows(app, "SELECT * FROM sessions"), readRows(app, "SELECT * FROM agents")]);
  for (const secret of [cookie.value, key]) {
    expect(rows).not.toContain(secret);
    expect(rows).toContain(createHash("sha256").update(secret).digest("hex"));
  }
});

test("what someone types is kept as text, and pages run only the app's own scripts", async ({ ada }) => {
  const typed = `Example'); DROP TABLE items; -- "><script>alert(1)</script>`;
  const lamp = await addItemDirectly(ada, { name: typed, distinction: typed, location: typed });
  const page = await ada.get(lamp);
  expect(await page.text()).not.toContain("<script>alert");
  expect(await page.text()).toContain("Example&#39;); DROP TABLE items; -- &quot;&gt;&lt;script&gt;alert(1)&lt;/script&gt;");
  const policy = page.headers()["content-security-policy"];
  for (const rule of ["default-src 'none'", "script-src 'self'", "form-action 'self'", "frame-ancestors 'none'"]) expect(policy).toContain(rule);
  expect(page.headers()["cache-control"]).toBe("no-store");
  expect(await (await ada.get("/")).text()).toContain("0 g known, 1 weight missing");
});

test("nothing that Ada's browser receives opens her photo around sign-in", async ({ ada, request }) => {
  const lamp = await addItemDirectly(ada, { name: "Example lamp" }, redPhoto);
  const received: string[] = [];
  for (const path of ["/", lamp, `${lamp}/photo`]) {
    const answer = await ada.get(path);
    received.push(JSON.stringify(answer.headers()), await answer.text());
  }
  const identifiers = new Set(received.join().match(/[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}/g));
  expect(identifiers.size).toBe(3); // Ada, her lamp and the opened edit form

  // Wrangler serves local objects here to anyone who knows their key.
  for (const key of ["", ...identifiers]) {
    expect((await request.get(`/cdn-cgi/local/r2/public/zaino-photos/${key}`)).status()).toBe(404);
  }
});
