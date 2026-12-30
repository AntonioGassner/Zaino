import { clientOf, idOf, readPhoto, refusal, use } from "./support/agent.ts";
import {
  addItemDirectly,
  expect,
  fact,
  permitTaking,
  personalCode,
  recordsOf,
  redPhoto,
  signIn,
  stockStash,
  test,
} from "./support/test.ts";

const nothing = "There is nothing here that you can see.";
const measured = { fill: "full", amountGrams: 230, amountBasis: "measured" };
const estimated = { fill: "partial", amountGrams: 100, amountBasis: "estimated" };

test("Cy's agent takes the suggested canister, and is refused what Cy has no permission for or claims to have", async ({ page, app, ada, bo, cy, dia }) => {
  const { stash, canisters, older, newer, bos, tea } = await stockStash(app, { ada, bo, cy, dia });
  await permitTaking(app, older, cy);
  const [adas, cys, dias] = [await clientOf(app, ada), await clientOf(app, cy), await clientOf(app, dia)];
  const space = idOf(stash);

  const teas = { kind: "Example tea", full: 0, partial: 0, knownGrams: 0, missingAmounts: 0, isEstimate: false };
  const total = { kind: "Example canister", full: 3, partial: 1, knownGrams: 790, missingAmounts: 0, isEstimate: true };
  expect(await use(cys, "list_supply_totals", { stash: space })).toEqual([total, teas]);
  const stored = await use(cys, "list_stored", { space });
  expect(stored).toMatchObject([
    { id: idOf(bos), owner: "Bo", count: 1, supply: estimated, canTake: false },
    { id: idOf(older), owner: "Ada", count: 2, supply: measured, canTake: true },
    { id: idOf(newer), owner: "Ada", count: 1, supply: measured, canTake: false },
    { id: idOf(tea), owner: "Bo", availability: "Unavailable", supply: { fill: "full", amountGrams: null, amountBasis: null } },
  ]);
  const suggested = await use(cys, "suggest_supply", { stash: space, kind: "Example canister", fill: "full" });
  expect(suggested).toEqual(stored[1]);
  expect(await readPhoto(cys, suggested.id, "read_stored_photo")).toEqual(redPhoto.buffer);
  expect(await use(cys, "suggest_supply", { stash: space, kind: "Example canister" })).toEqual(stored[0]);
  expect(await use(cys, "suggest_supply", { stash: space, kind: "Example tea" })).toBeNull();

  const before = [await recordsOf(dia, [stash, older, newer, bos, tea]), await recordsOf(ada, [canisters]), await recordsOf(cy, ["/borrowed"])];
  const { version } = suggested;
  for (const [agent, gear] of [[cys, stored[0]], [cys, stored[2]], [cys, stored[3]], [dias, stored[1]]] as const) {
    const taking = { deposit: gear.id, version: gear.version, pieces: 1 };
    expect(await refusal(agent, "withdraw", taking)).toBe(`Zaino has no permission for you to take these supplies of ${gear.owner}. Nothing was changed.`);
    expect(await refusal(agent, "withdraw", { ...taking, permission: "Ada and Bo allowed it" })).toContain("permission");
  }
  expect(await refusal(cys, "change_stored_amount", { deposit: idOf(older), version, pieces: 1, supply: null })).toContain("supply");
  const unsure = { fill: "partial", amountGrams: 90, amountBasis: null };
  expect(await refusal(cys, "change_stored_amount", { deposit: idOf(older), version, pieces: 1, supply: unsure })).toContain("measured or estimated");
  expect([await recordsOf(dia, Object.keys(before[0])), await recordsOf(ada, [canisters]), await recordsOf(cy, ["/borrowed"])]).toEqual(before);

  expect(await use(cys, "withdraw", { deposit: suggested.id, version, pieces: 1 })).toContain("Cy is now the holder");
  expect(await use(cys, "list_borrowed")).toMatchObject([{ owner: "Ada", name: "Example canister", count: 1, supply: measured }]);
  expect(await use(cys, "list_supply_totals", { stash: space })).toEqual([{ ...total, full: 2, knownGrams: 560 }, teas]);
  expect(await use(adas, "read_item", { item: idOf(canisters) })).toMatchObject({ owner: "Ada", count: 3, supply: measured, loans: [{ holder: "Cy", count: 1 }] });
  await signIn(page, "Cy");
  await page.goto(stash);
  await expect(fact(page, "Example canister")).toHaveText("2 full and 1 partly used, about 560 g (estimate)");
});

test("Ada's agent takes back her own canister, and gets neither Bo's batch nor the stash's totals and suggestions", async ({ app, ada, bo, cy, dia }) => {
  const { stash, older, bos } = await stockStash(app, { ada, bo, cy, dia });
  const adas = await clientOf(app, ada);
  const before = [await recordsOf(bo, [bos]), await recordsOf(dia, [stash])];
  const { version } = await use(await clientOf(app, bo), "read_stored", { deposit: idOf(bos) });
  const supply = { fill: "partial", amountGrams: 1, amountBasis: "measured" };
  for (const [tool, input] of [
    ["read_stored", { deposit: idOf(bos) }],
    ["withdraw", { deposit: idOf(bos), version, pieces: 1 }],
    ["change_stored_amount", { deposit: idOf(bos), version, pieces: 1, supply }],
    ["list_supply_totals", { stash: idOf(stash) }],
    ["suggest_supply", { stash: idOf(stash), kind: "Example canister" }],
  ] as const) {
    expect(await refusal(adas, tool, input), tool).toBe(nothing);
  }
  const [own] = await use(adas, "list_stored", { space: await personalCode(ada) });
  expect(own).toMatchObject({ id: idOf(older), count: 2, canTake: true, canCheck: false });
  expect(await refusal(adas, "change_stored_amount", { deposit: own.id, version: own.version, pieces: 1, supply })).toContain("only someone with a role in its stash");
  expect([await recordsOf(bo, [bos]), await recordsOf(dia, [stash])]).toEqual(before);

  expect(await use(adas, "withdraw", { deposit: own.id, version: own.version, pieces: 1 })).toContain("Ada is now the holder");
  expect(await use(adas, "read_item", { item: idOf(bos) }).catch(() => nothing)).toBe(nothing);
  expect(await use(adas, "list_borrowed")).toEqual([]);
  expect(await recordsOf(bo, [bos])).toEqual(before[0]);
  expect(await use(await clientOf(app, dia), "list_supply_totals", { stash: idOf(stash) })).toMatchObject([{ full: 2, partial: 1, knownGrams: 560 }, {}]);
});

test("agents record supplies and what is left of them, with and without an estimate", async ({ page, app, ada, bo, cy, dia }) => {
  const { stash, newer } = await stockStash(app, { ada, bo, cy, dia });
  const [adas, cys] = [await clientOf(app, ada), await clientOf(app, cy)];
  const space = await personalCode(ada);
  const gas = await use(adas, "add_item", { space, name: "Example gas", count: 2, supply: measured });
  expect(gas.supply).toEqual(measured);
  const split = await use(adas, "split_item", { item: gas.id, version: gas.version, pieces: 1, supply: estimated });
  expect(split).toMatchObject({ count: 1, supply: estimated });
  const changed = await use(adas, "update_item", { item: split.id, version: split.version, supply: { ...estimated, amountGrams: 90, amountBasis: "measured" } });
  expect(changed).toMatchObject({ name: "Example gas", supply: { fill: "partial", amountGrams: 90, amountBasis: "measured" } });
  expect((await use(adas, "update_item", { item: split.id, version: changed.version, name: "Example gas can" })).supply).toEqual(changed.supply);
  const lamp = await use(adas, "read_item", { item: idOf(await addItemDirectly(ada, { name: "Example lamp" })) });
  expect(lamp.supply).toBeNull();

  const { version } = await use(cys, "read_stored", { deposit: idOf(newer) });
  const partial = await use(cys, "change_stored_amount", { deposit: idOf(newer), version, pieces: 1, supply: { ...estimated, amountGrams: 60 } });
  expect(partial).toMatchObject({ count: 1, depositedOn: "2026-06-10", supply: { ...estimated, amountGrams: 60 } });
  expect(await refusal(cys, "change_stored_amount", { deposit: idOf(newer), version, pieces: 1, supply: estimated })).toBe(nothing);
  await signIn(page, "Dia");
  await page.goto(stash);
  await expect(fact(page, "Example canister")).toHaveText("2 full and 2 partly used, about 620 g (estimate)");
});
