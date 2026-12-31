import { clientOf, idOf, use } from "./support/agent.ts";
import {
  addItemDirectly,
  addNoteDirectly,
  addSpace,
  depositDirectly,
  depositForm,
  expect,
  expectColour,
  fact,
  giveAccess,
  itemEntry,
  lendDirectly,
  openForm,
  openSplitForm,
  permitDirectly,
  personalCode,
  recordsOf,
  redPhoto,
  signIn,
  test,
  withdrawDirectly,
} from "./support/test.ts";

test("Ada, without a role in the stash, finds and takes back her canister there and sees nothing of Bo's", async ({ page, app, ada, bo, dia }) => {
  const stash = await addSpace(app, "stash", "Example Stash", dia);
  const canister = await addItemDirectly(ada, { name: "Example canister", count: "2", condition: "good" }, redPhoto);
  const pot = await addItemDirectly(bo, { name: "Example pot", count: "2" }, redPhoto);
  await permitDirectly(ada, canister, dia);
  await permitDirectly(bo, pot, dia);
  const adas = await depositDirectly(dia, stash, "Example canister", "2");
  const bos = await depositDirectly(dia, stash, "Example pot", "2");
  const before = [await recordsOf(bo, ["/", pot, bos]), await recordsOf(dia, [bos])];

  await signIn(page, "Ada");
  await page.getByRole("link", { name: "Gear in stashes" }).click();
  await expect(page.getByRole("listitem")).toHaveCount(1);
  await expect(page.getByRole("listitem")).toContainText("At Example Stash");
  await page.getByRole("link", { name: "Example canister" }).click();
  await expect(fact(page, "Left by")).toHaveText("Ada");
  await expect(page.getByRole("link", { name: "Example Stash" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /seen it|Save condition/ })).toHaveCount(0);
  await page.getByRole("button", { name: "I have taken it" }).click();
  await expect(fact(page, "Last recorded holder")).toHaveText("Ada: 1, Unknown: 1");
  await expect(fact(page, "Count")).toHaveText("2, 1 on hand and 1 stored");
  await expect(page.getByText("Ada took 1 from Example Stash")).toBeVisible();

  expect(await (await ada.get("/borrowed")).text()).toContain("You have not borrowed anything");
  expect(await (await dia.get(adas)).text()).toContain("<dt>Count</dt><dd>1</dd>");
  const form = { ...(await openForm(dia, bos)), pieces: "1", condition: "broken", id: crypto.randomUUID() };
  for (const path of [stash, `${stash}/deposits/new`, bos, `${bos}/photo`]) expect((await ada.get(path)).status(), path).toBe(404);
  for (const action of ["withdraw", "sighting", "condition"]) expect((await ada.post(`${bos}/${action}`, { form })).status(), action).toBe(404);
  const own = await openForm(ada, adas);
  for (const action of ["sighting", "condition"]) {
    expect((await ada.post(`${adas}/${action}`, { form: { ...own, change: crypto.randomUUID(), condition: "broken" } })).status()).toBe(403);
  }
  expect([await recordsOf(bo, Object.keys(before[0])), await recordsOf(dia, [bos])]).toEqual(before);
});

test("taking one sling back makes Ada the holder of that one, on the phone and for the agent, and of no other", async ({ page, app, ada, dia }) => {
  const stash = await addSpace(app, "stash", "Example Stash", dia);
  const entry = { name: "Example sling", count: "5", weight: "60", condition: "good", location: "Example shed" };
  const slings = await addItemDirectly(ada, entry);
  await permitDirectly(ada, slings, dia);
  const deposit = await depositDirectly(dia, stash, "Example sling", "2");
  await signIn(page, "Ada");
  await page.goto(slings);
  await expect(fact(page, "Last recorded holder")).toHaveText("Unknown");
  await expect(fact(page, "Availability")).toHaveText("Available, 2 of 5");

  await page.goto(deposit);
  await page.getByRole("button", { name: "I have taken it" }).click();

  await expect(fact(page, "Last recorded holder")).toHaveText("Ada: 1, Unknown: 4");
  await expect(fact(page, "Count")).toHaveText("5, 4 on hand (1 with Ada, 3 unknown) and 1 stored");
  await expect(fact(page, "Availability")).toHaveText("Available, 2 of 5");
  await expect(fact(page, "Weight")).toHaveText("60 g each, 300 g together");
  await page.goto("/lent");
  await expect(page.getByText("Nothing is lent")).toBeVisible();
  const agent = await clientOf(app, ada);
  const inventory = await use(agent, "list_items", { space: await personalCode(ada) });
  expect(inventory).toMatchObject({ knownGrams: 300, items: [{ holder: "Ada: 1, Unknown: 4", count: 5, onHand: 4, heldCount: 1, usable: 2, stored: [{ count: 1 }], loans: [] }] });
  expect(inventory.items).toHaveLength(1);
});

test("after losing access to the stash, Cy can still see and return what they took there, and nothing else", async ({ page, app, ada, bo, cy, dia }) => {
  const stash = await addSpace(app, "stash", "Example Stash", dia);
  await giveAccess(dia, stash, cy);
  const canister = await addItemDirectly(ada, { name: "Example canister", count: "3", location: "Example shed" }, redPhoto);
  await permitDirectly(ada, canister, dia);
  const deposit = await depositDirectly(dia, stash, "Example canister", "3");
  const loan = await withdrawDirectly(cy, deposit, "2");
  await signIn(page, "Cy");
  await page.goto(deposit);
  await expect(page.getByRole("button", { name: "I have taken it" })).toBeVisible();
  const [taking, holding, checking] = [await openForm(cy, deposit), await openForm(cy, loan), await openForm(cy, deposit)];
  await permitDirectly(cy, loan, dia);

  expect((await dia.post(`${stash}/access/revoke`, { form: { person: await personalCode(cy) } })).status()).toBe(200);

  await page.reload();
  await expect(page.getByRole("heading", { name: "Not found" })).toBeVisible();
  const before = await recordsOf(dia, [stash, deposit]);
  for (const path of [stash, `${stash}/deposits/new`, deposit, `${deposit}/photo`, canister, `/gear/${loan.split("/")[2]}/permission`]) {
    expect((await cy.get(path)).status(), path).toBe(404);
  }
  for (const [action, form] of [["withdraw", taking], ["sighting", checking], ["condition", checking]] as const) {
    expect((await cy.post(`${deposit}/${action}`, { form: { ...form, pieces: "1", condition: "broken" } })).status(), action).toBe(404);
  }
  const handover = await cy.post(`${loan}/handover`, { form: { ...holding, person: await personalCode(bo), name: "" } });
  expect(handover.status()).toBe(403);
  expect(await handover.text()).toContain("You no longer have access to Example Stash, so you can only return its gear.");
  // What Cy let Dia record while they still could does not count any more.
  expect(await (await dia.get(`${stash}/deposits/new`)).text()).not.toContain("Example canister");
  expect(await recordsOf(dia, Object.keys(before))).toEqual(before);

  await page.goto(loan);
  await expect(fact(page, "Owner")).toHaveText("Ada");
  await expectColour(page.getByRole("img", { name: "Photo of Example canister" }), "red");
  await expect(page.getByRole("link", { name: /stash/ })).toHaveCount(0);
  await page.getByRole("button", { name: "Record its return" }).click();
  await expect(page.getByText("You have not borrowed anything")).toBeVisible();
  for (const path of [loan, `${loan}/photo`]) expect((await cy.get(path)).status()).toBe(404);
  expect(await (await ada.get(canister)).text()).toContain("<dd>3, 2 on hand and 1 stored</dd>");
});

test("nobody without a role reads or changes the stash, and no member can deposit gear that is not theirs to deposit", async ({
  app,
  ada,
  bo,
  cy,
  dia,
  request,
}) => {
  const stash = await addSpace(app, "stash", "Example Stash", dia);
  await giveAccess(dia, stash, cy);
  const others = await addSpace(app, "stash", "Another Stash", bo);
  const lamp = await addItemDirectly(ada, { name: "Example lamp", count: "2" }, redPhoto);
  const privatePot = await addItemDirectly(ada, { name: "Example private pot" }, redPhoto);
  await addNoteDirectly(ada, "Example private drill");
  const loan = await lendDirectly(ada, privatePot, { person: await personalCode(bo) });
  await permitDirectly(ada, lamp, dia);
  const deposit = await depositDirectly(dia, stash, "Example lamp");
  const before = [await recordsOf(dia, [stash, deposit]), await recordsOf(ada, ["/", lamp, privatePot]), await recordsOf(bo, [others, loan])];
  for (const page of Object.values(before[0])) expect(page).not.toMatch(/private|2 pieces|<dd>2/);
  for (const secret of [await personalCode(ada), lamp.split("/")[2]]) expect(before[0][deposit]).not.toContain(secret);

  const signedOut = { headers: { origin: app.url, cookie: "__Host-session=guess" } };
  const form = { ...(await openForm(dia, deposit)), pieces: "1", day: "2026-03-05", condition: "broken", person: await personalCode(bo) };
  const [itemId, loanId] = [privatePot, loan].map((path) => path.split("/")[2]);
  const reads = [stash, `${stash}/deposits/new`, deposit, `${deposit}/photo`, `/gear/${itemId}/permission`];
  const changes = [
    ...["withdraw", "sighting", "condition"].map((action) => `${deposit}/${action}`),
    `${stash}/deposits/new/${itemId}`,
    `/gear/${itemId}/permission`,
  ];
  for (const [person, options, status] of [[bo, {}, 404], [request, signedOut, 401]] as const) {
    for (const refusal of [
      ...(await Promise.all(reads.map((path) => person.get(path, options)))),
      ...(await Promise.all(changes.map((path) => person.post(path, { ...options, form })))),
    ]) {
      expect(refusal.status(), refusal.url()).toBe(status);
      expect(await refusal.text()).not.toMatch(/Example|Ada|Dia/);
    }
  }
  expect((await request.get("/stored", signedOut)).status()).toBe(401);

  for (const member of [cy, dia]) {
    expect(await (await member.get(`${stash}/deposits/new`)).text()).toContain("There is no gear that you can deposit");
    for (const gear of [itemId, loanId, lamp.split("/")[2], "guess"]) {
      const path = `${stash}/deposits/new/${gear}`;
      for (const refusal of [await member.get(path), await member.get(`${path}/photo`), await member.post(path, { form })]) {
        expect(refusal.status()).toBe(404);
        expect(await refusal.text()).not.toMatch(/Example|Ada/);
      }
    }
  }
  expect([await recordsOf(dia, [stash, deposit]), await recordsOf(ada, Object.keys(before[1])), await recordsOf(bo, [others, loan])]).toEqual(before);
});

test("a permission covers one deposit of that gear, and ends when it is used, taken back or the gear moves on", async ({ page, app, ada, bo, cy, dia }) => {
  const stash = await addSpace(app, "stash", "Example Stash", dia);
  const lamp = await addItemDirectly(ada, { name: "Example lamp", count: "4" });
  const permission = `/gear/${lamp.split("/")[2]}/permission`;
  const diasCode = await personalCode(dia);
  const allowed = async () => (await (await dia.get(`${stash}/deposits/new`)).text()).includes("Allowed by Ada");
  for (const [mistake, problem] of [
    [{ person: "guess" }, "Nobody here has this code."],
    [{ person: await personalCode(ada) }, "You can record this deposit yourself."],
    [{ pieces: "5" }, "from 1 to 4"],
  ] as const) {
    const refusal = await ada.post(permission, { form: { ...(await openForm(ada, permission)), person: diasCode, pieces: "1", ...mistake } });
    expect(refusal.status()).toBe(400);
    expect(await refusal.text()).toContain(problem);
  }
  expect(await allowed()).toBe(false);

  await signIn(page, "Ada");
  await page.goto(lamp);
  await page.getByRole("link", { name: "Let someone record that you left it in a stash" }).click();
  await page.getByLabel("Personal code").fill(diasCode);
  await page.getByRole("button", { name: "Allow it" }).click();
  await expect(page.getByRole("listitem")).toContainText("4 pieces");
  expect(await allowed()).toBe(true);
  const form = await depositForm(dia, stash, "Example lamp");
  const unused = { ...(await openForm(dia, form)), pieces: "1", day: "2026-03-05" };
  const end = (await (await ada.get(permission)).text()).match(/[^"]+\/end/)![0];
  await bo.post(end);
  expect(await allowed()).toBe(true);
  await page.getByRole("button", { name: "Take back from Dia" }).click();
  await expect(page.getByRole("listitem")).toHaveCount(0);
  expect((await dia.get(form)).status()).toBe(404);
  expect((await dia.post(form, { form: unused })).status()).toBe(404);

  await ada.post(permission, { form: { ...(await openForm(ada, permission)), person: diasCode, pieces: "1" } });
  const allowedOne = await depositForm(dia, stash, "Example lamp");
  const tooMany = await dia.post(allowedOne, { form: { ...(await openForm(dia, allowedOne)), pieces: "2", day: "2026-03-05" } });
  expect(tooMany.status()).toBe(409);
  expect(await (await ada.get(lamp)).text()).toContain("<dt>Count</dt><dd>4</dd>");
  await depositDirectly(dia, stash, "Example lamp", "1");
  expect(await allowed()).toBe(false);
  await permitDirectly(ada, lamp, dia);
  const loan = await lendDirectly(ada, lamp, { person: await personalCode(bo) });
  expect(await allowed()).toBe(false);

  await permitDirectly(bo, loan, dia);
  const listed = async () => (await (await dia.get(`${stash}/deposits/new`)).text()).includes("Allowed by Bo");
  expect(await listed()).toBe(true);
  for (const [holder, next] of [[bo, cy], [cy, bo]]) {
    await holder.post(`${loan}/handover`, { form: { ...(await openForm(holder, loan)), person: await personalCode(next), name: "" } });
    expect(await listed()).toBe(false);
  }
});

test("a permission that ended stays ended when the pieces or the giver's access come back", async ({ app, ada, cy, dia }) => {
  const [club, right] = [await addSpace(app, "association", "Example Club", ada), await addSpace(app, "association", "Example Diving Club", ada)];
  const stash = await addSpace(app, "stash", "Example Stash", dia);
  await giveAccess(ada, club, cy, "administrator");
  await giveAccess(dia, stash, cy);
  const rope = await addItemDirectly(cy, { name: "Example rope", count: "4" }, undefined, club);
  const canister = await addItemDirectly(ada, { name: "Example canister" });
  await permitDirectly(ada, canister, dia);
  const loan = await withdrawDirectly(cy, await depositDirectly(dia, stash, "Example canister"));

  const edit = async (count: string) => cy.post(rope, { form: { ...(await openForm(cy, rope)), ...itemEntry({ name: "Example rope", count }) } });
  const correct = async (from: string, to: string) =>
    ada.post(`${from}/owner`, { form: { ...(await openForm(ada, from)), owner: to.split("/")[2] } });
  const revoke = async (administrator: typeof ada, space: string) =>
    administrator.post(`${space}/access/revoke`, { form: { person: await personalCode(cy) } });
  for (const [reason, gear, end, restore] of [
    ["lent", rope, () => lendDirectly(cy, rope, { name: "Fay" }), async () => {
      const lent = (await (await cy.get(rope)).text()).match(/action="([^"]+\/return)"/)![1];
      await cy.post(lent, { form: { seen: "", change: crypto.randomUUID() } });
    }],
    ["fewer", rope, () => edit("3"), () => edit("4")],
    ["split", rope, async () => cy.post(`${rope}/split`, { form: await openSplitForm(cy, rope) }), () => edit("4")],
    ["another owner", rope, () => correct(rope, right), () => correct(rope, club)],
    ["contributor", rope, () => giveAccess(ada, club, cy), () => giveAccess(ada, club, cy, "administrator")],
    ["revoked", rope, () => revoke(ada, club), () => giveAccess(ada, club, cy, "administrator")],
    ["out of the stash", loan, () => revoke(dia, stash), () => giveAccess(dia, stash, cy)],
  ] as const) {
    const allowed = async () => (await (await dia.get(`${stash}/deposits/new`)).text()).includes("Allowed by Cy");
    await permitDirectly(cy, gear, dia);
    expect(await allowed(), reason).toBe(true);
    await end();
    expect(await allowed(), reason).toBe(false);
    await restore();
    expect((await cy.get(`/gear/${gear.split("/")[2]}/permission`)).status(), reason).toBe(200);
    expect(await allowed(), reason).toBe(false);
  }
});

test("Dia can still record Bo's deposit of the club's rope after Bo joins the club, once and for nobody else", async ({ page, app, ada, bo, cy, dia }) => {
  const club = await addSpace(app, "association", "Example Club", ada);
  const stash = await addSpace(app, "stash", "Example Stash", dia);
  await giveAccess(dia, stash, cy);
  const rope = await addItemDirectly(ada, { name: "Example rope", condition: "good" }, undefined, club);
  const loan = await lendDirectly(ada, rope, { person: await personalCode(bo) });
  await permitDirectly(bo, loan, dia);
  await giveAccess(ada, club, bo);
  await giveAccess(ada, club, bo);

  const form = await depositForm(dia, stash, "Example rope");
  const sent = { ...(await openForm(dia, form)), pieces: "1", day: "2026-03-05" };
  expect((await cy.get(form)).status()).toBe(404);
  expect((await cy.post(form, { form: sent })).status()).toBe(404);
  await signIn(page, "Dia");
  await page.goto(form);
  await page.getByLabel("day").fill("2026-03-05");
  await page.getByRole("button", { name: "Record the deposit" }).click();
  for (const [name, value] of [["Owner", "Example Club"], ["Left by", "Bo"], ["Recorded by", "Dia"], ["Last recorded holder", "Bo"]]) {
    await expect(fact(page, name), name).toHaveText(value);
  }
  expect((await dia.post(form, { form: sent })).status()).toBe(404);

  const [bos, dias] = [await clientOf(app, bo), await clientOf(app, dia)];
  expect(await use(dias, "list_stored", { space: idOf(stash) })).toMatchObject([{ owner: "Example Club", count: 1, depositor: "Bo", recorder: "Dia" }]);
  expect(await use(dias, "list_depositable")).toEqual([]);
  for (const agent of [bos, dias]) expect(await use(agent, "list_borrowed")).toEqual([]);
  expect(await use(bos, "read_item", { item: idOf(rope) })).toMatchObject({ holder: "Bo until stored", onHand: 0, loans: [], stored: [{ count: 1 }] });
});

test("a permission for a loan outlasts changes of roles that its giver does not need, and never comes back once they lost it", async ({ app, ada, bo, cy, dia }) => {
  const club = await addSpace(app, "association", "Example Club", ada);
  const stash = await addSpace(app, "stash", "Example Stash", dia);
  for (const person of [ada, cy]) await giveAccess(dia, stash, person);
  for (const person of [bo, cy]) await giveAccess(ada, club, person, "administrator");
  const canister = await addItemDirectly(ada, { name: "Example canister" });
  const rope = await addItemDirectly(ada, { name: "Example rope" }, undefined, club);
  await permitDirectly(ada, canister, dia);
  await permitDirectly(ada, rope, dia);
  // Cy has both, and took them from the stash.
  const canisterLoan = await withdrawDirectly(cy, await depositDirectly(dia, stash, "Example canister"));
  const ropeLoan = await withdrawDirectly(cy, await depositDirectly(dia, stash, "Example rope"));

  const agent = await clientOf(app, dia);
  const allowed = async () => {
    const gear: { name: string; allowedBy: string }[] = await use(agent, "list_depositable");
    return gear.map(({ name, allowedBy }) => `${name} by ${allowedBy}`).sort();
  };
  const revoke = async (person: typeof ada) =>
    expect((await dia.post(`${stash}/access/revoke`, { form: { person: await personalCode(person) } })).status()).toBe(200);
  const handOver = async (from: typeof ada, to: typeof ada) => {
    const form = { ...(await openForm(from, ropeLoan)), person: await personalCode(to), name: "" };
    expect((await from.post(`${ropeLoan}/handover`, { form })).status()).toBe(200);
  };

  // Cy as the holder, Ada as the owner of the canister and as an administrator of the club.
  await permitDirectly(cy, canisterLoan, dia);
  await permitDirectly(ada, canisterLoan, dia);
  await permitDirectly(ada, ropeLoan, dia);
  const [cysCanister, adasCanister, adasRope] = ["Example canister by Cy", "Example canister by Ada", "Example rope by Ada"];
  await giveAccess(dia, stash, cy);
  expect(await allowed(), "the holder's role saved again").toEqual([adasCanister, cysCanister, adasRope]);
  await giveAccess(dia, stash, ada, "administrator");
  await giveAccess(dia, stash, ada);
  expect(await allowed(), "another role of the owner in the stash").toEqual([adasCanister, cysCanister, adasRope]);
  await revoke(ada);
  expect(await allowed(), "no role of the owner in the stash").toEqual([adasCanister, cysCanister, adasRope]);

  await permitDirectly(bo, ropeLoan, dia);
  const form = await depositForm(dia, stash, "Allowed by Bo");
  const sent = { ...(await openForm(dia, form)), pieces: "1", day: "2026-03-05" };
  await giveAccess(ada, club, bo);
  expect(await allowed(), "a manager without the rope demoted").toEqual([adasCanister, cysCanister, adasRope]);
  await giveAccess(ada, club, bo, "administrator");
  expect(await allowed(), "and promoted").toEqual([adasCanister, cysCanister, adasRope]);
  expect((await dia.post(form, { form: sent })).status()).toBe(404);

  await revoke(cy);
  expect(await allowed(), "the holder without a role in the stash").toEqual([adasCanister, adasRope]);
  await permitDirectly(cy, ropeLoan, dia); // As an administrator of the club, although Cy lost access to the stash.
  expect(await allowed()).toEqual([adasCanister, adasRope, "Example rope by Cy"]);
  await giveAccess(ada, club, cy);
  expect(await allowed(), "that administrator demoted").toEqual([adasCanister, adasRope]);
  await giveAccess(ada, club, cy, "administrator");
  await giveAccess(dia, stash, cy);
  expect(await allowed(), "and promoted, with a role in the stash again").toEqual([adasCanister, adasRope]);

  await handOver(cy, bo);
  expect(await allowed(), "another holder").toEqual([adasCanister]);
  await handOver(bo, cy);
  await giveAccess(dia, stash, ada);
  expect(await allowed(), "the first holder again").toEqual([adasCanister]);
  await depositDirectly(dia, stash, "Example canister");
  expect(await allowed()).toEqual([]);
});

test("a club's administrators and members deposit its gear, Fay's loan included, and a correction moves only the owner", async ({ app, ada, bo, cy, dia }) => {
  const [club, right] = [await addSpace(app, "association", "Example Club", ada), await addSpace(app, "association", "Example Diving Club", ada)];
  const stash = await addSpace(app, "stash", "Example Stash", dia);
  for (const person of [ada, bo, cy]) await giveAccess(dia, stash, person);
  await giveAccess(ada, club, bo);
  const fin = await addItemDirectly(ada, { name: "Example fin" }, undefined, club);
  const rope = await addItemDirectly(ada, { name: "Example rope" }, undefined, club);
  await lendDirectly(ada, fin, { name: "Fay" });
  expect(await (await cy.get(`${stash}/deposits/new`)).text()).toContain("There is no gear that you can deposit");
  // Bo is a contributor of the club, who can deposit what is on hand but neither end a loan nor let others record it.
  await expect(depositForm(bo, stash, "Example fin")).rejects.toThrow();
  expect((await bo.get(`/gear/${rope.split("/")[2]}/permission`)).status()).toBe(404);
  const bos = await depositDirectly(bo, stash, "Example rope");
  expect(await (await cy.get(bos)).text()).toMatch(/Left by<\/dt><dd>Bo<.*Last recorded holder<\/dt><dd>Unknown</s);
  // All of the rope is at the stash, so whoever saw it saw it there.
  await bo.post(`${rope}/sighting`, { form: await openForm(bo, rope) });
  expect(await (await cy.get(bos)).text()).not.toContain("No sighting confirmed");
  const deposit = await depositDirectly(ada, stash, "Example fin");
  expect(await (await cy.get(deposit)).text()).toMatch(/Example Club<.*Left by<\/dt><dd>Fay<.*Recorded by<\/dt><dd>Ada</s);
  expect(await (await ada.get(`${club}/lent`)).text()).toContain("Nothing is lent");

  const change = async () => ({ seen: (await openForm(cy, deposit)).seen, change: crypto.randomUUID(), owner: right.split("/")[2] });
  const before = await recordsOf(cy, [deposit]);
  for (const person of [cy, dia]) expect((await person.post(`${fin}/owner`, { form: await change() })).status()).toBe(404);
  expect((await bo.post(`${fin}/owner`, { form: await change() })).status()).toBe(403);
  expect(await recordsOf(cy, [deposit])).toEqual(before);
  expect((await ada.post(`${fin}/owner`, { form: await change() })).status()).toBe(200);
  expect(await (await cy.get(deposit)).text()).toMatch(/Example Diving Club<.*Left by<\/dt><dd>Fay<.*Recorded by<\/dt><dd>Ada<.*5 March 2026/s);
  expect((await bo.post(`${bos}/withdraw`, { form: { ...(await openForm(bo, bos)), pieces: "1" } })).status()).toBe(200);
  expect(await (await ada.get(rope)).text()).toContain("<dt>Last recorded holder</dt><dd>Bo</dd>");
});
