import { clientOf, idOf, refusal, use } from "./support/agent.ts";
import { runScript } from "./support/app.ts";
import {
  addItemDirectly,
  addSpace,
  depositDirectly,
  expect,
  giveAccess,
  openForm,
  permitDirectly,
  permitTaking,
  personalCode,
  recordsOf,
  redPhoto,
  signIn,
  test,
  withdrawDirectly,
} from "./support/test.ts";

const canister = { name: "Example canister", count: "2", condition: "good", distinction: "Example valve", fill: "full", amount: "230" };

test("signed-out visitors and an administrator elsewhere get no batches, totals or suggestions and change no amounts", async ({
  app,
  ada,
  bo,
  dia,
  request,
}) => {
  const stash = await addSpace(app, "stash", "Example Stash", dia);
  const others = await addSpace(app, "stash", "Another Stash", bo);
  await addSpace(app, "association", "Another Club", bo);
  await permitDirectly(ada, await addItemDirectly(ada, canister, redPhoto), dia);
  const deposit = await depositDirectly(dia, stash, "Example canister", "2");
  const before = [await recordsOf(dia, [stash, deposit]), await recordsOf(ada, ["/", "/stored"]), await recordsOf(bo, ["/", others, "/borrowed"])];
  const earlier = app.log().length;

  const asked = "?kind=Example+canister&distinction=&fill=full";
  expect(await (await dia.get(`${stash}${asked}`)).text()).toMatch(/2 full, 460 g.*Use the oldest first.*Example valve/s);
  const form = { ...(await openForm(dia, deposit)), pieces: "1", fill: "partial", amount: "1", estimated: "on", condition: "broken" };
  const signedOut = { headers: { origin: app.url, cookie: "__Host-session=guess" } };
  for (const [person, options, status] of [[bo, {}, 404], [request, signedOut, 401]] as const) {
    for (const answer of [
      ...(await Promise.all([stash, `${stash}${asked}`, deposit, `${deposit}/photo`].map((path) => person.get(path, options)))),
      ...(await Promise.all(["withdraw", "amount", "condition", "sighting"].map((action) => person.post(`${deposit}/${action}`, { ...options, form })))),
    ]) {
      expect(answer.status(), answer.url()).toBe(status);
      expect(await answer.text()).not.toMatch(/Example|Ada|Dia|230 g|460 g/);
    }
  }
  const agent = await clientOf(app, bo);
  const { version } = await use(await clientOf(app, dia), "read_stored", { deposit: idOf(deposit) });
  const supply = { fill: "partial", amountGrams: 1, amountBasis: "measured" };
  for (const [tool, input] of [
    ["list_stored", { space: idOf(stash) }],
    ["list_supply_totals", { stash: idOf(stash) }],
    ["suggest_supply", { stash: idOf(stash), kind: "Example canister" }],
    ["read_stored", { deposit: idOf(deposit) }],
    ["read_stored_photo", { deposit: idOf(deposit) }],
    ["withdraw", { deposit: idOf(deposit), version, pieces: 1 }],
    ["change_stored_amount", { deposit: idOf(deposit), version, pieces: 1, supply }],
  ] as const) {
    expect(await refusal(agent, tool, input), tool).toBe("There is nothing here that you can see.");
    const call = { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: tool, arguments: input } };
    expect((await request.post("/mcp", { ...signedOut, data: call })).status(), tool).toBe(401);
  }
  const elsewhere = await (await bo.get(`${others}${asked}`)).text();
  expect(elsewhere).toContain("No usable Example canister here meets this request");
  expect(elsewhere).not.toMatch(/Ada|valve|230 g/);
  expect([await recordsOf(dia, [stash, deposit]), await recordsOf(ada, ["/", "/stored"]), await recordsOf(bo, Object.keys(before[2]))]).toEqual(before);

  await expect.poll(() => app.log().slice(earlier)).toContain("401 Unauthorized");
  expect(app.log().slice(earlier)).not.toMatch(/Example|valve|Ada/);
});

test("someone at this computer lets Cy take Ada's canisters and ends it, and an open page follows", async ({ page, app, ada, cy, dia }) => {
  const stash = await addSpace(app, "stash", "Example Stash", dia);
  await giveAccess(dia, stash, cy);
  await permitDirectly(ada, await addItemDirectly(ada, canister), dia);
  const deposit = await depositDirectly(dia, stash, "Example canister", "2");
  const code = await personalCode(cy);
  const canTake = async () => (await (await cy.get(deposit)).text()).includes("I have taken it");
  expect(await canTake()).toBe(false);

  expect(runScript("supply:permit", app.state, idOf(deposit), code).status).toBe(0);
  await signIn(page, "Cy");
  await page.goto(deposit);
  await expect(page.getByRole("button", { name: "I have taken it" })).toBeVisible();
  const refused = { status: 1, output: expect.stringContaining("Nothing was changed.") };
  for (const mistake of [[idOf(deposit), "guess"], ["--end", idOf(deposit), "guess"]]) {
    expect(runScript("supply:permit", app.state, ...mistake), mistake.join(" ")).toMatchObject(refused);
  }
  expect(await canTake()).toBe(true);
  expect(runScript("supply:permit", app.state, "--end", idOf(deposit), code).status).toBe(0);
  const before = await recordsOf(dia, [stash, deposit]);
  await page.getByRole("button", { name: "I have taken it" }).click();
  await expect(page.getByRole("alert")).toContainText("Zaino has no permission for you to take these supplies of Ada.");
  expect(await recordsOf(dia, Object.keys(before))).toEqual(before);

  await permitDirectly(ada, await addItemDirectly(ada, { name: "Example tarp", condition: "good" }), dia);
  const tarp = await depositDirectly(dia, stash, "Example tarp");
  expect(runScript("supply:permit", app.state, idOf(tarp), code), "a tarp is no supply").toMatchObject(refused);
  await withdrawDirectly(ada, deposit, "2");
  expect(runScript("supply:permit", app.state, idOf(deposit), code), "nothing is left there").toMatchObject(refused);
});

test("a permission to take supplies ends for good with the access to their stash or a corrected owner", async ({ app, ada, cy, dia }) => {
  const [club, right] = [await addSpace(app, "association", "Example Club", ada), await addSpace(app, "association", "Example Diving Club", ada)];
  const stash = await addSpace(app, "stash", "Example Stash", dia);
  await giveAccess(dia, stash, cy);
  const item = await addItemDirectly(ada, canister, redPhoto, club);
  await permitDirectly(ada, item, dia);
  const deposit = await depositDirectly(dia, stash, "Example canister", "2");
  const agent = await clientOf(app, cy);
  const [space, person] = [idOf(stash), await personalCode(cy)];
  const canTake = async () => (await use(agent, "read_stored", { deposit: idOf(deposit) })).canTake;
  const correct = async (to: string) =>
    ada.post(`${item}/owner`, { form: { ...(await openForm(ada, item)), owner: idOf(to) } });

  await permitTaking(app, deposit, cy);
  expect(await canTake()).toBe(true);
  await giveAccess(dia, stash, cy, "administrator");
  expect(await canTake()).toBe(true);
  const stale = await openForm(ada, item);
  await dia.post(`${deposit}/condition`, { form: { ...(await openForm(dia, deposit)), condition: "worn" } });
  expect((await ada.post(`${item}/owner`, { form: { ...stale, owner: idOf(right) } })).status()).toBe(409);
  expect(await canTake()).toBe(true);
  expect((await correct(right)).status()).toBe(200);
  expect(await canTake()).toBe(false);
  await correct(club);
  expect(await canTake()).toBe(false);

  await permitTaking(app, deposit, cy);
  const [taking, before] = [await openForm(cy, deposit), await recordsOf(dia, [stash, deposit])];
  const { version } = await use(agent, "read_stored", { deposit: idOf(deposit) });
  expect((await dia.post(`${stash}/access/revoke`, { form: { person } })).status()).toBe(200);
  for (const path of [stash, `${stash}?kind=Example+canister`, deposit, `${deposit}/photo`]) expect((await cy.get(path)).status(), path).toBe(404);
  for (const action of ["withdraw", "amount"]) {
    const form = { ...taking, pieces: "1", fill: "partial", amount: "1" };
    expect((await cy.post(`${deposit}/${action}`, { form })).status(), action).toBe(404);
  }
  for (const [tool, input] of [
    ["list_supply_totals", { stash: space }],
    ["suggest_supply", { stash: space, kind: "Example canister" }],
    ["withdraw", { deposit: idOf(deposit), version, pieces: 1 }],
    ["change_stored_amount", { deposit: idOf(deposit), version, pieces: 1, supply: { fill: "partial", amountGrams: 1, amountBasis: "measured" } }],
  ] as const) {
    expect(await refusal(agent, tool, input), tool).toBe("There is nothing here that you can see.");
  }
  expect(await recordsOf(dia, Object.keys(before))).toEqual(before);
  await giveAccess(dia, stash, cy);
  expect(await canTake()).toBe(false);
});
