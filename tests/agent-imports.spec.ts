import type { APIRequestContext } from "@playwright/test";
import { alter } from "./support/app.ts";
import { clientOf, idOf, openClient, refusal, use } from "./support/agent.ts";
import { addItemDirectly, addSpace, expect, giveAccess, personalCode, recordsOf, redPhoto, signIn, test } from "./support/test.ts";

/** The path of the only request that waits for the person. */
async function openRequest(person: APIRequestContext) {
  const paths = [...(await (await person.get("/agents")).text()).matchAll(/action="(\/agents\/requests\/[^"]+)\/confirm"/g)];
  expect(paths).toHaveLength(1);
  return paths[0][1];
}

/** A clear match, a new item and one that may be the club's 60 m rope. */
const mixedList = `name,weight_grams,distinction,condition,price
Example drill,3000,,good,80
Example lamp,100,,good,20
Example rope,3600,,good,120
`;

test("Dia's agent previews a list for the club, and only what she confirms on the phone is saved", async ({ page, app, dia }) => {
  const club = await addSpace(app, "association", "Example Club", dia);
  const drill = await addItemDirectly(dia, { name: "Example drill", weight: "2900", condition: "worn" }, undefined, club);
  const rope = await addItemDirectly(dia, { name: "Example rope", distinction: "60 m" }, undefined, club);
  await addItemDirectly(dia, { name: "Example lamp" });
  const agent = await clientOf(app, dia);
  const space = idOf(club);
  const before = await recordsOf(dia, ["/", club, drill, rope]);

  const preview = await use(agent, "preview_import", { space, csv: mixedList });
  expect(preview).toEqual({
    import: expect.any(String),
    version: expect.any(String),
    into: "Example Club",
    new: [{ row: 3, name: "Example lamp", count: null, weightGrams: 100, distinction: null, condition: "good", location: null }],
    matching: [
      {
        row: 2,
        item: idOf(drill),
        name: "Example drill",
        differences: [
          { detail: "weightGrams", live: 2900, listed: 3000 },
          { detail: "condition", live: "worn", listed: "good" },
        ],
      },
    ],
    uncertain: [
      {
        ...{ row: 4, name: "Example rope", count: null, weightGrams: 3600, distinction: null, condition: "good", location: null },
        reason: "It may be gear that is already here.",
        candidates: [await use(agent, "read_item", { item: idOf(rope) })],
      },
    ],
    columnsLeftOut: ["price"],
  });
  const chosen = {
    import: preview.import,
    version: preview.version,
    resolve: [{ row: 4, item: idOf(rope) }],
    replace: [{ row: 2, detail: "weightGrams" }],
  };
  const asked = await use(agent, "apply_import", chosen);
  expect(asked).toBe(`Nothing has changed yet. Dia has to confirm this at ${app.url}/agents first.`);
  // Another list that waits too is not confirmed with this one.
  const other = await use(agent, "preview_import", { space, csv: "name\nExample sled\n" });
  await use(agent, "apply_import", { import: other.import, version: other.version });
  expect(await recordsOf(dia, Object.keys(before))).toEqual(before);

  await signIn(page, "Dia");
  await page.goto("/agents");
  const request = page.getByRole("listitem").filter({ hasText: "Example drill" });
  await expect(request).toContainText("Example agent asks to import a list into Example Club");
  await expect(request).toContainText("1 new item");
  await expect(request).toContainText("Row 2, Example drill: Replace the weight 2900 g with 3000 g");
  await expect(request).toContainText("Row 4, Example rope: It is Example rope, 60 m");
  await request.getByRole("link", { name: "See the whole list" }).click();
  await expect(page.getByRole("region", { name: "New (1)" })).toContainText("Example lamp");
  await page.goto("/agents");
  await request.getByRole("button", { name: "Confirm" }).click();
  await expect(request).toHaveCount(0);

  const { items } = await use(agent, "list_items", { space });
  expect(items).toMatchObject([
    { name: "Example drill", weightGrams: 3000, condition: "worn" },
    { name: "Example lamp", weightGrams: 100, condition: "good", owner: "Example Club", holder: null },
    { name: "Example rope", weightGrams: null, distinction: "60 m", condition: null },
  ]);
  expect(await (await dia.get("/")).text()).toContain("0 g known, 1 weight missing");
});

test("Ada confirms her agent's personal import, and a repeated one adds nothing and keeps her photo", async ({ app, ada }) => {
  const agent = await clientOf(app, ada);
  const space = await personalCode(ada);
  const csv = "name,count,weight_grams\nExample carabiner,6,50\nExample lamp,1,\n";
  const importList = async () => {
    const preview = await use(agent, "preview_import", { space, csv });
    await use(agent, "apply_import", { import: preview.import, version: preview.version });
    expect((await ada.post(`${await openRequest(ada)}/confirm`)).status()).toBe(200);
    return preview;
  };

  expect(await importList()).toMatchObject({ into: "Ada", new: { length: 2 }, matching: [], uncertain: [] });
  const { items } = await use(agent, "list_items", { space });
  expect(items).toMatchObject([{ name: "Example carabiner", count: 6 }, { name: "Example lamp", owner: "Ada", holder: null, lastChecked: null }]);
  const lamp = items[1];
  await use(agent, "set_photo", { item: lamp.id, version: lamp.version, jpeg: redPhoto.buffer.toString("base64") });

  expect(await importList()).toMatchObject({ new: [], matching: [{ differences: [] }, { item: lamp.id, differences: [] }] });
  const after = await use(agent, "list_items", { space });
  expect(after).toMatchObject({ knownGrams: 300, missingWeights: 1, items: [{ count: 6 }, { id: lamp.id, hasPhoto: true }] });
  expect(after.items).toHaveLength(2);
});

test("agents of a contributor, outsiders and signed-out callers cannot preview or ask for an import", async ({ app, ada, bo, cy, dia }) => {
  const club = await addSpace(app, "association", "Example Club", dia);
  await addSpace(app, "association", "Example Ski Club", bo);
  const stash = await addSpace(app, "stash", "Example Stash", dia);
  await giveAccess(dia, club, cy);
  await addItemDirectly(dia, { name: "Example drill", weight: "2900" }, undefined, club);
  await addItemDirectly(ada, { name: "Example drill", weight: "2800" });
  const [space, adas, csv] = [idOf(club), await personalCode(ada), "name,weight_grams\nExample drill,3000\n"];
  const [dias, cys, bos] = [await clientOf(app, dia), await clientOf(app, cy), await clientOf(app, bo)];
  const before = [await recordsOf(dia, [club]), await recordsOf(ada, ["/"])];
  const preview = await use(dias, "preview_import", { space, csv });
  const application = { import: preview.import, version: preview.version, replace: [{ row: 2, detail: "weightGrams" }] };

  expect(await refusal(cys, "preview_import", { space, csv })).toBe("Only an administrator can do this. Nothing was changed.");
  for (const [agent, destination] of [[bos, space], [bos, adas], [cys, adas], [dias, adas], [dias, idOf(stash)]] as const) {
    expect(await refusal(agent, "preview_import", { space: destination, csv })).toBe("There is nothing here that you can see.");
  }
  for (const agent of [cys, bos]) {
    const refused = await refusal(agent, "apply_import", application);
    expect(refused).toContain("This import is no longer open.");
    expect(refused).not.toMatch(/Example|2900/);
  }
  for (const key of ["", preview.import]) await expect(openClient(app, key)).rejects.toThrow();
  expect(await refusal(dias, "apply_import", { ...application, confirmed: true })).not.toContain("Example");
  expect(await refusal(dias, "apply_import", { ...application, replace: [{ row: 2, detail: "name" }] })).toContain("Choose only what the preview offers");
  const earlier = app.log().length;
  expect(await refusal(dias, "preview_import", { space, csv: "name,count\nsecret,secret\n" })).toBe(
    "Row 2: Give the number of pieces as a whole number from 1 to 9999.",
  );
  expect(app.log().slice(earlier)).not.toContain("secret");
  for (const person of [ada, bo, cy, dia]) expect(await (await person.get("/agents")).text()).not.toContain("asks to import");
  expect([await recordsOf(dia, [club]), await recordsOf(ada, ["/"])]).toEqual(before);
});

test("a confirmation saves nothing once Dia's access has ended or the records have changed", async ({ app, bo, dia }) => {
  const club = await addSpace(app, "association", "Example Club", dia);
  await giveAccess(dia, club, bo, "administrator");
  const drill = idOf(await addItemDirectly(dia, { name: "Example drill", weight: "2900" }, undefined, club));
  const [agent, bos] = [await clientOf(app, dia), await clientOf(app, bo)];
  const [space, person] = [idOf(club), await personalCode(dia)];
  const ask = async () => {
    const preview = await use(agent, "preview_import", { space, csv: "name,weight_grams\nExample drill,3000\nExample lamp,\n" });
    const choices = { import: preview.import, version: preview.version, replace: [{ row: 2, detail: "weightGrams" }] };
    await use(agent, "apply_import", choices);
    return { choices, request: await openRequest(dia) };
  };
  const expectRefused = async (request: string, reason: string) => {
    const refused = await dia.post(`${request}/confirm`);
    expect(refused.status()).toBe(409);
    expect(await refused.text()).toContain(reason);
    expect(await use(bos, "list_items", { space })).toMatchObject({ items: { length: 1 } });
  };

  const revoked = await ask();
  await bo.post(`${club}/access/revoke`, { form: { person } });
  await expectRefused(revoked.request, "This import is no longer open.");
  await giveAccess(bo, club, dia, "administrator");
  expect(await (await dia.get("/agents")).text()).not.toContain("asks to import");
  expect(await refusal(agent, "apply_import", revoked.choices)).toContain("This import is no longer open.");

  // Dia has confirmed, and her access ends before the import is saved.
  const confirmed = await ask();
  const endAccess = `DELETE FROM access WHERE person_id = '${person}' AND space_id = '${space}'`;
  alter(app, "d1/miniflare-D1DatabaseObject", `CREATE TRIGGER revoked AFTER DELETE ON agent_requests BEGIN ${endAccess}; END`);
  await expectRefused(confirmed.request, "This import is no longer open.");
  alter(app, "d1/miniflare-D1DatabaseObject", "DROP TRIGGER revoked");
  await giveAccess(bo, club, dia, "administrator");

  const outdated = await ask();
  await use(bos, "update_item", { item: drill, version: "", weightGrams: 2950 });
  await expectRefused(outdated.request, "because the inventory changed after the preview");
  expect(await use(bos, "list_items", { space })).toMatchObject({ knownGrams: 2950 });

  const refused = await ask();
  expect((await dia.post(`${refused.request}/refuse`)).status()).toBe(200);
  expect(await use(bos, "list_items", { space })).toMatchObject({ knownGrams: 2950, items: { length: 1 } });
});

test("Dia can import an agent's list from its preview, which shows what the agent chose", async ({ page, app, bo, dia }) => {
  const club = await addSpace(app, "association", "Example Club", dia);
  const drill = idOf(await addItemDirectly(dia, { name: "Example drill", weight: "2900", condition: "worn" }, undefined, club));
  const rope = idOf(await addItemDirectly(dia, { name: "Example rope", distinction: "60 m" }, undefined, club));
  const [agent, space] = [await clientOf(app, dia), idOf(club)];
  const { import: id, version } = await use(agent, "preview_import", { space, csv: mixedList });
  const choices = { resolve: [{ row: 4, item: rope }], replace: [{ row: 2, detail: "weightGrams" }] };
  await use(agent, "apply_import", { import: id, version, ...choices });
  const request = await openRequest(dia);
  expect((await bo.get(request)).status()).toBe(404);
  await signIn(page, "Dia");
  await page.goto("/agents");

  await page.getByRole("link", { name: "See the whole list" }).click();
  await expect(page.getByRole("checkbox", { name: "Replace the weight 2900 g with 3000 g" })).toBeChecked();
  await expect(page.getByRole("checkbox", { name: "Replace the condition Worn with Good" })).not.toBeChecked();
  await expect(page.getByLabel("What to do with row 4").locator("option:checked")).toContainText("It is Example rope, 60 m");
  await page.getByRole("button", { name: "Import", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Example Club" })).toBeVisible();

  const { items } = await use(agent, "list_items", { space });
  expect(items).toMatchObject([{ id: drill, weightGrams: 3000, condition: "worn" }, { name: "Example lamp" }, { id: rope }]);
  expect(items).toHaveLength(3);
  expect((await dia.get(request)).status()).toBe(404);
  await page.goto("/agents");
  await expect(page.getByText("asks to import")).toHaveCount(0);
});
