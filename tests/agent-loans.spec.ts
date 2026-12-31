import { clientOf, readPhoto, refusal, use } from "./support/agent.ts";
import {
  addItemDirectly,
  addKitDirectly,
  addNoteDirectly,
  addSpace,
  depositDirectly,
  expect,
  fact,
  giveAccess,
  idOf,
  lendDirectly,
  personalCode,
  recordsOf,
  redPhoto,
  signIn,
  test,
} from "./support/test.ts";

const nothing = "There is nothing here that you can see.";

test("Ada's agent lends Bo two of six carabiners, and Bo's agent sees just those and returns them", async ({ page, app, ada, bo }) => {
  const known = { name: "Example carabiner", count: "6", weight: "50", condition: "good", holder: "owner", location: "Example shed" };
  const item = idOf(await addItemDirectly(ada, known, redPhoto));
  const [adas, bos] = [await clientOf(app, ada), await clientOf(app, bo)];
  const [space, person] = [await personalCode(ada), await personalCode(bo)];

  const lent = await use(adas, "lend_item", { item, version: "", pieces: 2, person });
  const loan = { id: expect.any(String), holder: "Bo", count: 2, since: expect.any(String), version: "" };
  expect(lent).toMatchObject({ owner: "Ada", count: 6, onHand: 4, holder: "Ada: 4, Bo: 2", availability: "Available", condition: "good", loans: [loan] });
  expect(await use(adas, "list_items", { space })).toMatchObject({ knownGrams: 300, items: [{ count: 6, onHand: 4 }] });
  expect(await use(adas, "list_lent", { space })).toEqual([{ holder: "Bo", gear: [{ item, name: "Example carabiner", ...loan }] }]);

  const borrowed = await use(bos, "list_borrowed");
  expect(borrowed).toEqual([
    {
      id: lent.loans[0].id,
      owner: "Ada",
      name: "Example carabiner",
      count: 2,
      weightGrams: 50,
      supply: null,
      distinction: null,
      condition: "good",
      hasPhoto: true,
      since: lent.loans[0].since,
      canHandOver: true,
      version: "",
    },
  ]);
  expect(await use(bos, "list_items", { space: person })).toEqual({ knownGrams: 0, missingWeights: 0, items: [] });
  await use(bos, "return_loan", { loan: borrowed[0].id, version: "" });
  expect(await use(bos, "list_borrowed")).toEqual([]);

  const returned = await use(adas, "read_item", { item });
  expect(returned).toMatchObject({ count: 6, onHand: 6, holder: "Ada", availability: "Available", loans: [] });
  await signIn(page, "Ada");
  await page.goto(`/items/${item}`);
  await expect(fact(page, "Count")).toHaveText("6");
});

test("an agent is told when gear that its person can see has no photo, borrowed or in a stash", async ({ app, ada, bo, dia }) => {
  const loan = await lendDirectly(ada, await addItemDirectly(ada, { name: "Example lamp" }), { person: await personalCode(bo) });
  const stash = await addSpace(app, "stash", "Example Stash", dia);
  await addItemDirectly(dia, { name: "Example rope" });
  const deposit = await depositDirectly(dia, stash, "Example rope");
  const [bos, dias] = [await clientOf(app, bo), await clientOf(app, dia)];
  expect(await refusal(bos, "read_borrowed_photo", { loan: idOf(loan) })).toBe("This gear has no photo.");
  expect(await refusal(dias, "read_stored_photo", { deposit: idOf(deposit) })).toBe("This gear has no photo.");
  expect(await refusal(dias, "read_borrowed_photo", { loan: idOf(loan) })).toBe("There is nothing here that you can see.");
  expect(await refusal(bos, "read_stored_photo", { deposit: idOf(deposit) })).toBe("There is nothing here that you can see.");
});

test("Bo's agent hands Ada's lamp to Cy, and neither side can undo that with an older version", async ({ app, ada, bo, cy }) => {
  const lamp = idOf(await addItemDirectly(ada, { name: "Example lamp", location: "Example shed" }, redPhoto));
  const kit = idOf(await addKitDirectly(ada, "Example kit", [`/items/${lamp}`]));
  const note = idOf(await addNoteDirectly(ada, "Example drill"));
  const [adas, bos, cys] = [await clientOf(app, ada), await clientOf(app, bo), await clientOf(app, cy)];
  const [space, person] = [await personalCode(ada), await personalCode(cy)];
  const { loans } = await use(adas, "lend_item", { item: lamp, version: "", pieces: 1, person: await personalCode(bo) });
  const loan = loans[0].id;
  expect(await refusal(adas, "hand_over", { loan, version: "", person })).toBe(nothing);

  for (const [mistake, problem] of [
    [{}, "Give either a personal code or a name"],
    [{ person, name: "Fay" }, "Give either a personal code or a name"],
    [{ person: "guess" }, "Nobody here has this code."],
    [{ person: space }, "This person owns it or has it already."],
  ] as const) {
    expect(await refusal(bos, "hand_over", { loan, version: "", ...mistake })).toContain(problem);
  }
  await use(bos, "hand_over", { loan, version: "", person });

  const stale = await refusal(adas, "return_loan", { loan, version: "" });
  expect(stale).toContain("the loan changed after you read it");
  expect(stale).toContain("Zaino cannot tell who is right");
  for (const [tool, input] of [["return_loan", {}], ["hand_over", { name: "Fay" }], ["read_borrowed_photo", undefined]] as const) {
    expect(await refusal(bos, tool, input ? { loan, version: "", ...input } : { loan }), tool).toBe(nothing);
  }
  expect(await use(adas, "read_item", { item: lamp })).toMatchObject({ holder: "Cy", onHand: 0, availability: "Unavailable" });
  expect(await use(bos, "list_borrowed")).toEqual([]);

  const [borrowed] = await use(cys, "list_borrowed");
  expect(borrowed).toMatchObject({ id: loan, owner: "Ada", name: "Example lamp" });
  expect(JSON.stringify(borrowed)).not.toContain("Example shed");
  expect(await readPhoto(cys, loan, "read_borrowed_photo")).toEqual(redPhoto.buffer);
  for (const [tool, input] of [
    ["read_item", { item: lamp }],
    ["read_photo", { item: lamp }],
    ["update_item", { item: lamp, version: borrowed.version, name: "Taken" }],
    ["list_items", { space }],
    ["list_lent", { space }],
    ["read_kit", { kit }],
    ["list_notes", { space }],
    ["update_note", { note, version: "", lender: "Taken", gear: "Taken" }],
  ] as const) {
    expect(await refusal(cys, tool, input), tool).toBe(nothing);
  }
  await use(cys, "return_loan", { loan, version: borrowed.version });
  expect(await refusal(cys, "read_borrowed_photo", { loan })).toBe(nothing);
  expect(await use(adas, "read_item", { item: lamp })).toMatchObject({ holder: "Ada", onHand: 1, loans: [] });
});

test("Ada's agent records loans with people who have no account, and never lends more than she has", async ({ app, ada, bo }) => {
  const known = { name: "Example sling", count: "6", weight: "50" };
  const item = idOf(await addItemDirectly(ada, known));
  const agent = await clientOf(app, ada);
  const space = await personalCode(ada);
  const lent = await use(agent, "lend_item", { item, version: "", pieces: 2, name: "Fay" });
  expect(lent).toMatchObject({ owner: "Ada", loans: [{ holder: "Fay", count: 2 }] });

  const { version } = lent;
  expect(await refusal(agent, "lend_item", { item, version, pieces: 5, name: "Fay" })).toContain("fewer pieces are on hand");
  expect(await refusal(agent, "lend_item", { item, version: "", pieces: 1, name: "Fay" })).toContain("the item changed after you read it");
  expect(await refusal(agent, "split_item", { item, version, pieces: 5 })).toContain("too few are on hand");
  expect(await refusal(agent, "update_item", { item, version, count: 1 })).toContain("2 pieces are lent");
  expect(await use(agent, "read_item", { item })).toEqual(lent);
  await use(agent, "return_loan", { loan: lent.loans[0].id, version: "" });
  expect(await use(agent, "list_lent", { space })).toEqual([]);

  const rope = await use(agent, "add_borrowed", { name: "Example rope", count: 1, owner: "Gil" });
  expect(await use(agent, "list_borrowed")).toEqual([rope]);
  expect(rope).toMatchObject({ owner: "Gil", name: "Example rope", count: 1, weightGrams: null });
  expect(await use(agent, "list_items", { space })).toMatchObject({ knownGrams: 300, missingWeights: 0, items: [{ name: "Example sling" }] });
  expect(await refusal(agent, "hand_over", { loan: rope.id, version: "", name: "Fay" })).toContain("nobody could see this loan any more");
  await use(agent, "return_loan", { loan: rope.id, version: "" });
  expect(await use(agent, "list_borrowed")).toEqual([]);

  const loan = idOf(await lendDirectly(ada, `/items/${item}`, { person: await personalCode(bo) }));
  await use(await clientOf(app, bo), "hand_over", { loan, version: "", name: "Fay" });
  expect(await use(agent, "list_lent", { space })).toMatchObject([{ holder: "Fay", gear: [{ id: loan }] }]);
});

test("the club's agents see who has its gear, and a holder's agent keeps only that gear without access", async ({ app, ada, bo, cy, dia }) => {
  const club = await addSpace(app, "association", "Example Club", ada);
  await giveAccess(ada, club, cy);
  const sack = await addItemDirectly(ada, { name: "Example sack" }, undefined, club);
  const rope = await addItemDirectly(ada, { name: "Example rope" }, redPhoto, club);
  await addNoteDirectly(ada, "Example drill", club);
  const [adas, bos, cys, dias] = [await clientOf(app, ada), await clientOf(app, bo), await clientOf(app, cy), await clientOf(app, dia)];
  const space = idOf(club);
  await use(adas, "lend_item", { item: idOf(sack), version: "", pieces: 1, person: await personalCode(dia) });
  const loan = idOf(await lendDirectly(ada, rope, { person: await personalCode(cy) }));
  const holders = [{ holder: "Cy", gear: [{ name: "Example rope" }] }, { holder: "Dia", gear: [{ name: "Example sack" }] }];
  for (const agent of [adas, cys]) expect(await use(agent, "list_lent", { space })).toMatchObject(holders);
  const [diasLoan] = await use(dias, "list_borrowed");
  expect(diasLoan).toMatchObject({ owner: "Example Club", name: "Example sack", canHandOver: true });

  const before = await recordsOf(ada, [club, `${club}/lent`, sack, rope]);
  for (const agent of [bos, dias]) expect(await refusal(agent, "list_lent", { space })).toBe(nothing);
  expect(await refusal(bos, "return_loan", { loan: diasLoan.id, version: "" })).toBe(nothing);
  expect(await refusal(bos, "hand_over", { loan: diasLoan.id, version: "", name: "Fay" })).toBe(nothing);
  for (const [tool, input] of [
    ["return_loan", { loan: diasLoan.id, version: "" }],
    ["lend_item", { item: idOf(rope), version: "", pieces: 1, name: "Fay" }],
  ] as const) {
    expect(await refusal(cys, tool, input)).toBe("Only an administrator can do this. Nothing was changed.");
  }
  await ada.post(`${club}/access/revoke`, { form: { person: await personalCode(cy) } });
  expect(await use(cys, "list_borrowed")).toMatchObject([{ id: loan, name: "Example rope", canHandOver: false }]);
  expect(await readPhoto(cys, loan, "read_borrowed_photo")).toEqual(redPhoto.buffer);
  expect(await refusal(cys, "hand_over", { loan, version: "", person: await personalCode(bo) })).toContain("you can only return its gear");
  for (const tool of ["list_items", "list_lent", "list_notes"]) expect(await refusal(cys, tool, { space }), tool).toBe(nothing);
  expect(await refusal(cys, "read_item", { item: idOf(rope) })).toBe(nothing);
  expect(await refusal(cys, "change_condition", { item: idOf(rope), version: "", condition: "broken" })).toBe(nothing);
  expect(await recordsOf(ada, Object.keys(before))).toEqual(before);

  await use(cys, "return_loan", { loan, version: "" });
  expect(await use(cys, "list_borrowed")).toEqual([]);
  expect(await refusal(cys, "read_borrowed_photo", { loan })).toBe(nothing);
  expect((await cy.get(`/loans/${loan}`)).status()).toBe(404);
  expect(await use(adas, "list_lent", { space })).toMatchObject([{ holder: "Dia" }]);
  await use(dias, "hand_over", { loan: diasLoan.id, version: "", person: await personalCode(bo) });
  expect(await use(dias, "list_borrowed")).toEqual([]);
  const [bosLoan] = await use(bos, "list_borrowed");
  expect(bosLoan).toMatchObject({ id: diasLoan.id, owner: "Example Club", name: "Example sack" });
  expect(await refusal(bos, "list_items", { space })).toBe(nothing);
  await use(adas, "return_loan", { loan: diasLoan.id, version: bosLoan.version });
  expect(await use(bos, "list_borrowed")).toEqual([]);
});
