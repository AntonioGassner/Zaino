import { clientOf, readPhoto, refusal, use } from "./support/agent.ts";
import {
  addItemDirectly,
  addSpace,
  depositDirectly,
  expect,
  fact,
  giveAccess,
  idOf,
  lendDirectly,
  openForm,
  permitDirectly,
  personalCode,
  recordsOf,
  redPhoto,
  signIn,
  test,
  withdrawDirectly,
} from "./support/test.ts";

const nothing = "There is nothing here that you can see.";
const notInStash = "You can see this gear, but only someone with a role in its stash can do this. Nothing was changed.";

test("Dia's agent records Bo's deposit, Cy's agent checks and takes the rope, and Bo's cannot undo that", async ({ page, app, ada, bo, cy, dia }) => {
  const club = await addSpace(app, "association", "Example Club", ada);
  const stash = await addSpace(app, "stash", "Example Stash", dia);
  await giveAccess(dia, stash, cy);
  const rope = await addItemDirectly(ada, { name: "Example rope", weight: "3600", condition: "good" }, redPhoto, club);
  const loan = await lendDirectly(ada, rope, { person: await personalCode(bo) });
  await permitDirectly(bo, loan, dia);
  const [adas, bos, cys, dias] = [await clientOf(app, ada), await clientOf(app, bo), await clientOf(app, cy), await clientOf(app, dia)];
  const space = idOf(stash);

  const [gear] = await use(dias, "list_depositable");
  const known = { owner: "Example Club", name: "Example rope", count: 1, weightGrams: 3600, distinction: null, condition: "good", supply: null, hasPhoto: true };
  expect(gear).toEqual({ ...known, id: expect.any(String), lent: true, depositor: "Bo", allowedBy: "Bo", version: "" });
  const day = "2026-03-05";
  expect(await refusal(cys, "deposit", { stash: space, gear: gear.id, version: "", pieces: 1, day })).toBe(nothing);
  expect(await refusal(dias, "deposit", { stash: space, gear: gear.id, version: "", pieces: 2, day })).toContain("Nothing was recorded.");
  expect(await refusal(dias, "deposit", { stash: space, gear: gear.id, version: "", pieces: 1, day: "2999-01-01" })).toContain("cannot be in the future");
  const deposited = await use(dias, "deposit", { stash: space, gear: gear.id, version: "", pieces: 1, day });
  expect(deposited).toEqual({
    ...known,
    id: expect.any(String),
    stash: "Example Stash",
    depositor: "Bo",
    recorder: "Dia",
    depositedOn: day,
    lastHolder: "Bo",
    responsible: null,
    lastChecked: null,
    availability: "Available",
    canCheck: true,
    canTake: true,
    version: expect.any(String),
  });
  for (const agent of [bos, dias]) expect(await use(agent, "list_borrowed")).toEqual([]);
  expect(await use(dias, "list_depositable")).toEqual([]);
  expect(await use(adas, "read_item", { item: idOf(rope) })).toMatchObject({
    holder: "Bo until stored",
    location: null,
    onHand: 0,
    loans: [],
    availability: "Available",
    stored: [{ id: deposited.id, stash: "Example Stash", count: 1, lastHolder: "Bo" }],
  });
  for (const [tool, input] of [["list_items", { space: idOf(club) }], ["read_item", { item: idOf(rope) }], ["list_stored", { space: idOf(club) }], ["correct_owner", { item: idOf(rope), version: deposited.version, owner: idOf(club) }]] as const) {
    expect(await refusal(dias, tool, input), tool).toBe(nothing);
  }

  const { id: deposit, version } = deposited;
  const seen = await use(cys, "confirm_stored_sighting", { deposit, version });
  expect(seen).toEqual({ ...deposited, lastChecked: expect.any(String) });
  expect(await readPhoto(cys, deposit, "read_stored_photo")).toEqual(redPhoto.buffer);
  const worn = await use(cys, "change_stored_condition", { deposit, version, condition: "worn" });
  expect(worn).toEqual({ ...seen, condition: "worn", version: expect.any(String) });
  expect(await use(cys, "list_stored", { space })).toEqual([worn]);
  await signIn(page, "Dia");
  await page.goto(`/deposits/${deposit}`);
  await expect(fact(page, "Condition")).toHaveText("Worn");
  await expect(fact(page, "Deposited")).toHaveText("5 March 2026");

  expect(await refusal(cys, "withdraw", { deposit, version, pieces: 1 })).toContain("Nothing was taken.");
  expect(await refusal(cys, "withdraw", { deposit, version: worn.version, pieces: 2 })).toContain("Nothing was taken.");
  expect(await use(cys, "list_stored", { space })).toEqual([worn]);
  expect(await use(cys, "withdraw", { deposit, version: worn.version, pieces: 1 })).toContain("Cy is now the holder");
  expect(await use(cys, "list_stored", { space })).toEqual([]);
  expect(await use(cys, "list_borrowed")).toMatchObject([{ owner: "Example Club", name: "Example rope", canHandOver: true }]);
  expect(await refusal(bos, "return_loan", { loan: idOf(loan), version: "" })).toBe(nothing);
  expect(await refusal(adas, "return_loan", { loan: idOf(loan), version: "" })).toBe(nothing);
  expect(await use(adas, "read_item", { item: idOf(rope) })).toMatchObject({
    holder: "Cy",
    availability: "Unavailable",
    stored: [],
    withdrawals: [{ stash: "Example Stash", count: 1, taker: "Cy", depositor: "Bo", recorder: "Dia", depositedOn: day }],
  });
});

test("Ada's agent finds and takes back only her own gear, and outsiders' agents see nothing of the stash", async ({ app, ada, bo, cy, dia }) => {
  const stash = await addSpace(app, "stash", "Example Stash", dia);
  const others = await addSpace(app, "stash", "Another Stash", cy);
  const canister = await addItemDirectly(ada, { name: "Example canister", count: "2" });
  await permitDirectly(ada, canister, dia);
  await permitDirectly(bo, await addItemDirectly(bo, { name: "Example pot" }, redPhoto), dia);
  const [own, bosGear] = [idOf(await depositDirectly(dia, stash, "Example canister", "2")), idOf(await depositDirectly(dia, stash, "Example pot"))];
  const secret = idOf(await addItemDirectly(ada, { name: "Example private lamp" }));
  const [adas, cys, dias] = [await clientOf(app, ada), await clientOf(app, cy), await clientOf(app, dia)];
  const before = [await recordsOf(dia, [stash, `/deposits/${own}`, `/deposits/${bosGear}`]), await recordsOf(cy, [others]), await recordsOf(ada, ["/"])];

  const [stored] = await use(adas, "list_stored", { space: await personalCode(ada) });
  expect(stored).toMatchObject({ id: own, stash: "Example Stash", name: "Example canister", canCheck: false, canTake: true });
  const calls = (deposit: string, version: string): [string, Record<string, unknown>][] => [
    ["read_stored", { deposit }],
    ["read_stored_photo", { deposit }],
    ["confirm_stored_sighting", { deposit, version }],
    ["change_stored_condition", { deposit, version, condition: "broken" }],
    ["withdraw", { deposit, version, pieces: 1 }],
  ];
  const { version } = await use(dias, "read_stored", { deposit: bosGear });
  const day = "2026-03-05";
  for (const [agent, deposits] of [[adas, [bosGear]], [cys, [bosGear, own]]] as const) {
    for (const [tool, input] of [
      ...deposits.flatMap((deposit) => calls(deposit, version)),
      ["list_stored", { space: idOf(stash) }],
      ["deposit", { stash: idOf(stash), gear: secret, version: "", pieces: 1, day }],
    ] as [string, Record<string, unknown>][]) {
      expect(await refusal(agent, tool, input), tool).toBe(nothing);
    }
  }
  for (const [agent, place] of [[dias, stash], [cys, others]] as const) {
    expect(await use(agent, "list_depositable")).toEqual([]);
    expect(await refusal(agent, "deposit", { stash: idOf(place), gear: secret, version: "", pieces: 1, day })).toBe(nothing);
  }
  expect(await refusal(adas, "confirm_stored_sighting", { deposit: own, version: stored.version })).toBe(notInStash);
  expect(await refusal(adas, "change_stored_condition", { deposit: own, version: stored.version, condition: "broken" })).toBe(notInStash);
  expect([await recordsOf(dia, Object.keys(before[0])), await recordsOf(cy, [others]), await recordsOf(ada, ["/"])]).toEqual(before);

  expect(await use(adas, "withdraw", { deposit: own, version: stored.version, pieces: 1 })).toContain("Ada is now the holder");
  expect(await use(adas, "read_item", { item: idOf(canister) })).toMatchObject({ holder: "Ada: 1, Unknown: 1", onHand: 1, stored: [{ count: 1 }], loans: [] });
});

test("Ada's agent reads where the slings at home are apart from those in a stash, and can send that back", async ({ app, ada, dia }) => {
  const stash = await addSpace(app, "stash", "Example Stash", dia);
  await giveAccess(dia, stash, ada);
  const item = idOf(await addItemDirectly(ada, { name: "Example sling", count: "5", location: "Example shed" }));
  await depositDirectly(ada, stash, "Example sling", "2");
  const agent = await clientOf(app, ada);
  const apart = { location: "Example shed", onHand: 3, stored: [{ stash: "Example Stash", count: 2 }] };
  const { version, location } = await use(agent, "read_item", { item });
  expect(await use(agent, "update_item", { item, version, location })).toMatchObject(apart);
  await depositDirectly(ada, stash, "Example sling", "3");
  expect(await use(agent, "read_item", { item })).toMatchObject({ location: "Example shed", onHand: 0, stored: [{ count: 2 }, { count: 3 }] });
});

test("Ada, who manages the club but lost her role in the stash, takes its rope there and hands it over, and a contributor cannot take it", async ({
  app,
  ada,
  bo,
  cy,
  dia,
}) => {
  const club = await addSpace(app, "association", "Example Club", ada);
  await giveAccess(ada, club, cy);
  const stash = await addSpace(app, "stash", "Example Stash", dia);
  const rope = await addItemDirectly(ada, { name: "Example rope", count: "3" }, undefined, club);
  await permitDirectly(ada, rope, dia);
  const deposit = await depositDirectly(dia, stash, "Example rope", "3");
  await giveAccess(dia, stash, ada);
  expect((await dia.post(`${stash}/access/revoke`, { form: { person: await personalCode(ada) } })).status()).toBe(200);

  const before = await recordsOf(cy, [deposit, rope]);
  expect(before[deposit]).not.toContain("I have taken it");
  const { seen } = await openForm(ada, deposit);
  expect((await cy.post(`${deposit}/withdraw`, { form: { id: crypto.randomUUID(), seen, pieces: "1" } })).status()).toBe(403);
  const cys = await clientOf(app, cy);
  expect(await use(cys, "read_stored", { deposit: idOf(deposit) })).toMatchObject({ canCheck: false, canTake: false });
  expect(await refusal(cys, "withdraw", { deposit: idOf(deposit), version: seen, pieces: 1 })).toBe(notInStash);
  expect(await recordsOf(cy, [deposit, rope])).toEqual(before);

  const loan = await withdrawDirectly(ada, deposit);
  const handover = { ...(await openForm(ada, loan)), person: await personalCode(bo), name: "" };
  expect((await ada.post(`${loan}/handover`, { form: handover })).status()).toBe(200);
  expect(await (await bo.get(loan)).text()).toContain("Example rope");
  await withdrawDirectly(ada, deposit);
  const adas = await clientOf(app, ada);
  const [taken] = await use(adas, "list_borrowed");
  expect(taken).toMatchObject({ canHandOver: true });
  expect(await use(adas, "hand_over", { loan: taken.id, version: taken.version, name: "Fay" })).toContain("Handed over.");
});

for (const role of ["contributor", "administrator"] as const) {
  test(`a stash ${role} deposits their own gear, checks it, marks it and takes part of it, with an agent and with requests`, async ({ app, cy, dia }) => {
    const stash = await addSpace(app, "stash", "Example Stash", dia);
    await giveAccess(dia, stash, cy, role);
    const sling = await addItemDirectly(cy, { name: "Example sling", count: "3" });
    const agent = await clientOf(app, cy);
    const [gear] = await use(agent, "list_depositable");
    expect(gear).toMatchObject({ id: idOf(sling), lent: false, depositor: "Cy", allowedBy: null, count: 3 });
    const { id: deposit, version } = await use(agent, "deposit", { stash: idOf(stash), gear: gear.id, version: gear.version, pieces: 2, day: "2026-03-05" });
    await use(agent, "confirm_stored_sighting", { deposit, version });
    const worn = await use(agent, "change_stored_condition", { deposit, version, condition: "worn" });
    expect(worn).toMatchObject({ count: 2, condition: "worn", depositedOn: "2026-03-05", lastChecked: expect.any(String) });
    await use(agent, "withdraw", { deposit: worn.id, version: worn.version, pieces: 1 });
    expect(await use(agent, "list_stored", { space: idOf(stash) })).toMatchObject([{ id: worn.id, count: 1 }]);
    await withdrawDirectly(cy, `/deposits/${worn.id}`);
    await depositDirectly(cy, stash, "Example sling");
    expect(await use(agent, "list_stored", { space: idOf(stash) })).toMatchObject([{ count: 1, depositor: "Cy", recorder: "Cy" }]);
  });
}

test("Cy's agent keeps only what Cy took once access to the stash ends, and only Dia's confirmation ends it", async ({ page, app, ada, cy, dia }) => {
  const stash = await addSpace(app, "stash", "Example Stash", dia);
  await giveAccess(dia, stash, cy);
  await permitDirectly(ada, await addItemDirectly(ada, { name: "Example canister", count: "2" }, redPhoto), dia);
  const deposit = idOf(await depositDirectly(dia, stash, "Example canister", "2"));
  const [cys, dias] = [await clientOf(app, cy), await clientOf(app, dia)];
  const [space, person] = [idOf(stash), await personalCode(cy)];
  await use(cys, "withdraw", { deposit, version: (await use(cys, "read_stored", { deposit })).version, pieces: 1 });
  const { version } = await use(cys, "read_stored", { deposit });
  const [loan] = await use(cys, "list_borrowed");

  for (const tool of ["grant_access", "revoke_access"]) {
    const role = tool === "grant_access" ? { role: "administrator" } : {};
    expect(await refusal(cys, tool, { space, person, ...role })).toBe("Only an administrator can do this. Nothing was changed.");
  }
  expect(await use(dias, "revoke_access", { space, person })).toContain("Nothing has changed yet.");
  expect(await use(cys, "list_stored", { space })).toHaveLength(1);
  await signIn(page, "Dia");
  await page.goto("/agents");
  await page.getByRole("button", { name: "Confirm" }).click();
  await expect(page.getByRole("button", { name: "Confirm" })).toHaveCount(0);

  const before = await recordsOf(dia, [stash, `/deposits/${deposit}`]);
  for (const [tool, input] of [
    ["list_stored", { space }],
    ["read_stored", { deposit }],
    ["read_stored_photo", { deposit }],
    ["confirm_stored_sighting", { deposit, version }],
    ["change_stored_condition", { deposit, version, condition: "broken" }],
    ["withdraw", { deposit, version, pieces: 1 }],
    ["deposit", { stash: space, gear: loan.id, version: loan.version, pieces: 1, day: "2026-03-05" }],
  ] as const) {
    expect(await refusal(cys, tool, input), tool).toBe(nothing);
  }
  expect(await use(cys, "list_depositable")).toEqual([]);
  expect(await recordsOf(dia, Object.keys(before))).toEqual(before);
  expect(await use(cys, "list_borrowed")).toEqual([{ ...loan, canHandOver: false }]);
  expect(await readPhoto(cys, loan.id, "read_borrowed_photo")).toEqual(redPhoto.buffer);
  expect(await refusal(cys, "hand_over", { loan: loan.id, version: loan.version, name: "Fay" })).toContain("You no longer have access to Example Stash");
  await use(cys, "return_loan", { loan: loan.id, version: loan.version });
  expect(await use(cys, "list_borrowed")).toEqual([]);
  expect(await refusal(cys, "read_borrowed_photo", { loan: loan.id })).toBe(nothing);
});
