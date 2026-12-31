import type { APIRequestContext } from "@playwright/test";
import type { App } from "./support/app.ts";
import { clientOf, openRequests, readPhoto, recordCalls, refusal, use } from "./support/agent.ts";
import {
  addItemDirectly,
  addKitDirectly,
  addNoteDirectly,
  addSpace,
  bluePhoto,
  expect,
  fact,
  giveAccess,
  idOf,
  personalCode,
  recordsOf,
  redPhoto,
  signIn,
  test,
} from "./support/test.ts";

/** Example Club with one of each record, which Dia administers and to which Cy contributes. */
async function fillClub(app: App, dia: APIRequestContext, cy: APIRequestContext) {
  const club = await addSpace(app, "association", "Example Club", dia);
  await giveAccess(dia, club, cy);
  const item = await addItemDirectly(dia, { name: "Example rope", count: "2", location: "Example shed" }, redPhoto, club);
  const kit = await addKitDirectly(dia, "Example kit", [item], club);
  const note = await addNoteDirectly(dia, "Example drill", club);
  return {
    club,
    item,
    ids: { space: idOf(club), item: idOf(item), kit: idOf(kit), note: idOf(note) },
    pages: [club, `${club}/kits`, `${club}/notes`, `${club}/access`, item, kit, note],
  };
}

test("Dia's agent asks to give and take back access, and only her confirmation on the phone does it", async ({ page, app, cy, dia }) => {
  const club = await addSpace(app, "association", "Example Club", dia);
  const stash = await addSpace(app, "stash", "Example Stash", dia);
  await giveAccess(dia, stash, cy);
  const [person, space] = [await personalCode(cy), idOf(club)];
  const agent = await clientOf(app, dia);
  const members = async () => (await use(agent, "list_members", { space })).map(({ name, role }: Record<string, string>) => [name, role]);
  await signIn(page, "Dia");

  const asked = await use(agent, "grant_access", { space, person, role: "contributor" });
  expect(asked).toBe(`Nothing has changed yet. Dia has to confirm this at ${app.url}/agents first.`);
  await use(agent, "grant_access", { space, person, role: "contributor" });
  expect(await refusal(agent, "grant_access", { space, person, role: "contributor", confirmed: true })).not.toContain("Cy");
  expect(await members()).toEqual([["Dia", "administrator"]]);
  expect((await cy.get(club)).status()).toBe(404);

  await page.getByRole("link", { name: "Agents" }).click();
  const request = page.getByRole("listitem").filter({ hasText: "asks" });
  await expect(request).toHaveCount(1);
  await expect(request).toContainText("Example agent asks to give Cy access to Example Club");
  await expect(request).toContainText("Contributor");
  await expect(request).toContainText(person);
  await request.getByRole("button", { name: "Confirm" }).click();
  await expect(request).toHaveCount(0);
  expect(await members()).toEqual([["Cy", "contributor"], ["Dia", "administrator"]]);
  expect((await cy.get(club)).status()).toBe(200);

  await use(agent, "revoke_access", { space, person });
  expect((await cy.get(club)).status()).toBe(200);
  await page.reload();
  await expect(request).toContainText("Example agent asks to revoke Cy's access to Example Club");
  await request.getByRole("button", { name: "Refuse" }).click();
  await expect(request).toHaveCount(0);
  expect((await cy.get(club)).status()).toBe(200);
  await use(agent, "revoke_access", { space, person });
  await page.reload();
  await request.getByRole("button", { name: "Confirm" }).click();
  await expect(request).toHaveCount(0);
  expect(await members()).toEqual([["Dia", "administrator"]]);
  expect((await cy.get(club)).status()).toBe(404);
  expect((await cy.get(stash)).status()).toBe(200);
});

test("a confirmed owner correction moves that item to that owner, once, and nothing else", async ({ page, app, dia }) => {
  const [club, right, wrong] = [
    await addSpace(app, "association", "Example Club", dia),
    await addSpace(app, "association", "Example Diving Club", dia),
    await addSpace(app, "association", "Example Ski Club", dia),
  ];
  const [fin, rope] = [
    await addItemDirectly(dia, { name: "Example fin", location: "Example shed" }, redPhoto, club),
    await addItemDirectly(dia, { name: "Example rope" }, undefined, club),
  ];
  const agent = await clientOf(app, dia);
  const correct = (item: string, owner: string) => use(agent, "correct_owner", { item: idOf(item), version: "", owner: idOf(owner) });
  const ownerOf = async (item: string) => (await use(agent, "read_item", { item: idOf(item) })).owner;

  await correct(fin, right);
  const [confirmed] = await openRequests(dia);
  await correct(rope, wrong);
  await signIn(page, "Dia");
  await page.goto("/agents");
  const request = page.getByRole("listitem").filter({ hasText: "Example fin" });
  await expect(request).toContainText("Example agent asks to correct the owner of Example fin from Example Club to Example Diving Club");
  // Nothing that is sent with the confirmation counts.
  const claims = { item: idOf(rope), owner: idOf(wrong), change: JSON.stringify({ kind: "owner", item: idOf(rope), owner: idOf(wrong) }) };
  expect((await dia.post(`${confirmed}/confirm`, { form: claims })).status()).toBe(200);
  expect([await ownerOf(fin), await ownerOf(rope)]).toEqual(["Example Diving Club", "Example Club"]);
  await page.goto(fin);
  await expect(fact(page, "Location")).toHaveText("Example shed");

  const { version } = await use(agent, "read_item", { item: idOf(fin) });
  await use(agent, "correct_owner", { item: idOf(fin), version, owner: idOf(wrong) });
  for (const answer of ["confirm", "refuse"]) {
    const again = await dia.post(`${confirmed}/${answer}`);
    expect(again.status()).toBe(409);
    expect(await again.text()).toContain("This request is no longer open.");
  }
  expect([await ownerOf(fin), await ownerOf(rope)]).toEqual(["Example Diving Club", "Example Club"]);
  expect(await openRequests(dia)).toHaveLength(2);
});

test("a request that no longer fits the records changes nothing when it is confirmed, and stays away", async ({ app, ada, cy, dia }) => {
  const club = await addSpace(app, "association", "Example Club", dia);
  const right = await addSpace(app, "association", "Example Diving Club", dia);
  const other = await addSpace(app, "association", "Example Ski Club", dia);
  await giveAccess(dia, club, cy, "administrator");
  const fin = await addItemDirectly(dia, { name: "Example fin" }, undefined, club);
  const agent = await clientOf(app, dia);
  const [space, diasCode, adasCode] = [idOf(club), await personalCode(dia), await personalCode(ada)];
  const confirm = async (path: string) => {
    const answer = await dia.post(`${path}/confirm`);
    expect(answer.status()).toBe(409);
    return answer.text();
  };

  for (const owner of [right, other]) await use(agent, "correct_owner", { item: idOf(fin), version: "", owner: idOf(owner) });
  const [correction] = await openRequests(dia);
  await use(agent, "change_condition", { item: idOf(fin), version: "", condition: "worn" });
  expect(await confirm(correction)).toContain("because the item changed");
  expect(await (await dia.get("/agents")).text()).not.toContain("Example fin");
  expect((await use(agent, "read_item", { item: idOf(fin) })).owner).toBe("Example Club");

  await giveAccess(dia, club, cy);
  await use(agent, "revoke_access", { space, person: diasCode });
  const [revocation] = await openRequests(dia);
  expect(await confirm(revocation)).toContain("Example Club needs an administrator. Make someone else one first.");
  expect((await dia.get(`${club}/access`)).status()).toBe(200);

  for (const role of ["administrator", "contributor"]) await use(agent, "grant_access", { space, person: adasCode, role });
  const [grant] = await openRequests(dia);
  await giveAccess(dia, club, cy, "administrator");
  await cy.post(`${club}/access`, { form: { person: diasCode, role: "contributor" } });
  expect(await confirm(grant)).toContain("This request is no longer open.");
  expect(await openRequests(dia)).toEqual([]);
  await giveAccess(cy, club, dia, "administrator");
  expect(await openRequests(dia)).toEqual([]);
  expect((await ada.get(club)).status()).toBe(404);
});

test("a request about someone's access ends when that access changes, and does not come back", async ({ app, ada, bo, cy, dia }) => {
  const club = await addSpace(app, "association", "Example Club", dia);
  await giveAccess(dia, club, bo, "administrator");
  const agent = await clientOf(app, dia);
  const [space, person] = [idOf(club), await personalCode(cy)];
  await use(agent, "grant_access", { space, person: await personalCode(ada), role: "contributor" });
  const unrelated = await openRequests(dia);

  await use(agent, "grant_access", { space, person, role: "contributor" });
  const [, grant] = await openRequests(dia);
  // Dia's page still says that Cy has no access.
  await giveAccess(bo, club, cy, "administrator");
  const late = await dia.post(`${grant}/confirm`);
  expect(late.status()).toBe(409);
  expect(await late.text()).toContain("This request is no longer open.");
  expect((await cy.get(`${club}/access`)).status()).toBe(200);

  await use(agent, "revoke_access", { space, person });
  await dia.post(`${club}/access/revoke`, { form: { person } });
  await giveAccess(dia, club, cy);
  expect(await openRequests(dia)).toEqual(unrelated);
  expect((await cy.get(club)).status()).toBe(200);
});

for (const loss of ["demoted", "revoked"] as const) {
  test(`requests of Dia's agent end for good when she is ${loss}, also if she never opens the page meanwhile`, async ({ app, ada, bo, dia }) => {
    const [club, right] = [await addSpace(app, "association", "Example Club", dia), await addSpace(app, "association", "Example Diving Club", dia)];
    await giveAccess(dia, club, bo, "administrator");
    const fin = await addItemDirectly(dia, { name: "Example fin" }, undefined, club);
    const mask = await addItemDirectly(dia, { name: "Example mask" }, undefined, right);
    const agent = await clientOf(app, dia);
    const [adas, bos, dias] = [await personalCode(ada), await personalCode(bo), await personalCode(dia)];
    await use(agent, "grant_access", { space: idOf(right), person: adas, role: "contributor" });
    const unrelated = await openRequests(dia);
    await use(agent, "grant_access", { space: idOf(club), person: adas, role: "administrator" });
    await use(agent, "revoke_access", { space: idOf(club), person: bos });
    await use(agent, "correct_owner", { item: idOf(fin), version: "", owner: idOf(right) });
    await use(agent, "correct_owner", { item: idOf(mask), version: "", owner: idOf(club) });
    const asked = await openRequests(dia);
    expect(asked).toHaveLength(5);

    if (loss === "demoted") await giveAccess(bo, club, dia);
    else expect((await bo.post(`${club}/access/revoke`, { form: { person: dias } })).status()).toBe(200);
    await giveAccess(bo, club, dia, "administrator");
    for (const path of asked.filter((path) => !unrelated.includes(path))) {
      const late = await dia.post(`${path}/confirm`);
      expect(late.status()).toBe(409);
      expect(await late.text()).toContain("This request is no longer open.");
    }
    expect(await openRequests(dia)).toEqual(unrelated);
    expect((await ada.get(club)).status()).toBe(404);
    expect((await bo.get(`${club}/access`)).status()).toBe(200);
    expect((await use(agent, "read_item", { item: idOf(fin) })).owner).toBe("Example Club");
    expect((await use(agent, "read_item", { item: idOf(mask) })).owner).toBe("Example Diving Club");
  });
}

test("nobody but Dia can answer her agent's request, and it ends with the agent", async ({ app, bo, cy, dia, request }) => {
  const { club, ids } = await fillClub(app, dia, cy);
  const agent = await clientOf(app, dia);
  await use(agent, "grant_access", { space: ids.space, person: await personalCode(bo), role: "administrator" });
  const [path] = await openRequests(dia);

  const signedOut = { headers: { origin: app.url } };
  const anotherSite = { headers: { origin: "https://example.com" }, form: {} };
  for (const [person, options, status] of [[bo, {}, 409], [cy, {}, 409], [request, signedOut, 401], [dia, anotherSite, 403]] as const) {
    for (const answer of ["confirm", "refuse"]) {
      const refused = await person.post(`${path}/${answer}`, options);
      expect(refused.status()).toBe(status);
      expect(await refused.text()).not.toContain("Example");
    }
  }
  expect((await bo.get(club)).status()).toBe(404);
  expect(await openRequests(bo)).toEqual([]);
  expect(await openRequests(dia)).toEqual([path]);

  const disconnect = (await (await dia.get("/agents")).text()).match(/\/agents\/[\da-f-]+\/disconnect/)![0];
  expect(await (await dia.post(disconnect)).text()).not.toContain("asks");
  expect((await dia.post(`${path}/confirm`)).status()).toBe(409);
  expect((await bo.get(club)).status()).toBe(404);
});

test("Cy's agent checks club gear and reads its notes, but manages nothing until Cy's access ends", async ({ page, app, bo, cy, dia }) => {
  const { club, item, ids, pages } = await fillClub(app, dia, cy);
  const other = await addSpace(app, "association", "Example Diving Club", dia);
  const stash = await addSpace(app, "stash", "Example Stash", dia);
  await giveAccess(dia, stash, cy);
  const pot = await addItemDirectly(cy, { name: "Example pot" });
  const [agent, outsider] = [await clientOf(app, cy), await clientOf(app, bo)];
  const people = [await personalCode(bo), await personalCode(cy), await personalCode(dia)];

  const seen = await use(agent, "confirm_sighting", { item: ids.item, version: "" });
  expect(seen).toMatchObject({ owner: "Example Club", holder: null, lastChecked: expect.any(String) });
  const worn = await use(agent, "change_condition", { item: ids.item, version: "", condition: "worn" });
  expect(worn).toEqual({ ...seen, condition: "worn", availability: "Available", usable: 2, version: worn.version });
  expect(await use(agent, "list_notes", { space: ids.space })).toMatchObject([{ lender: "Example lender", gear: "Example drill" }]);
  expect((await use(agent, "read_kit", { kit: ids.kit })).items).toEqual([worn]);
  await signIn(page, "Dia");
  await page.goto(item);
  await expect(fact(page, "Condition")).toHaveText("Worn");
  await expect(fact(page, "Location")).toHaveText("Example shed");
  await expect(fact(page, "Last checked")).not.toHaveText("No sighting confirmed");

  const before = await recordsOf(dia, pages);
  const calls = recordCalls(ids, worn.version);
  const sensitive: typeof calls = [
    ["list_members", { space: ids.space }],
    ...people.flatMap((person): typeof calls => [
      ["grant_access", { space: ids.space, person, role: "administrator" }],
      ["revoke_access", { space: ids.space, person }],
    ]),
    ["correct_owner", { item: ids.item, version: worn.version, owner: idOf(other) }],
  ];
  const contributed = ["list_items", "list_lent", "list_kits", "list_notes", "read_item", "read_photo", "read_kit", "change_condition", "confirm_sighting"];
  const managed = [...calls.filter(([tool]) => !contributed.includes(tool)), ...sensitive];
  expect(managed).toHaveLength(17);
  for (const [tool, input] of managed) {
    expect(await refusal(agent, tool, input), tool).toBe("Only an administrator can do this. Nothing was changed.");
  }
  expect(await openRequests(cy)).toEqual([]);
  for (const [tool, input] of [...calls, ...sensitive]) {
    expect(await refusal(outsider, tool, input), tool).toBe("There is nothing here that you can see.");
  }

  await page.goto(`${club}/access`);
  await page.getByRole("button", { name: "Revoke access of Cy" }).click();
  await expect(page.getByRole("listitem")).toHaveText([/^Dia/]);
  for (const [tool, input] of [...calls, ...sensitive]) {
    expect(await refusal(agent, tool, input), tool).toBe("There is nothing here that you can see.");
  }
  expect((await use(agent, "list_spaces")).map(({ name }: { name: string }) => name)).toEqual(["Cy", "Example Stash"]);
  expect((await use(agent, "read_item", { item: idOf(pot) })).name).toBe("Example pot");
  const withoutAccess = pages.filter((path) => !path.endsWith("/access"));
  expect(await recordsOf(dia, withoutAccess)).toEqual(Object.fromEntries(withoutAccess.map((path) => [path, before[path]])));
});

test("Dia's agent maintains the club's gear, kits and notes, while other clubs and private gear stay protected", async ({
  app,
  bo,
  cy,
  dia,
}) => {
  const { club, ids } = await fillClub(app, dia, cy);
  const { space, item, kit, note } = ids;
  const others = await addSpace(app, "association", "Another Club", bo);
  const drill = await addItemDirectly(bo, { name: "Bo's club drill" }, undefined, others);
  const lamp = await addItemDirectly(cy, { name: "Cy's lamp" });
  const agent = await clientOf(app, dia);
  const people = [await personalCode(bo), await personalCode(cy)];
  const before = [await recordsOf(bo, [others, `${others}/access`, drill]), await recordsOf(cy, ["/", lamp])];

  const { version } = await use(agent, "set_photo", { item, version: "", jpeg: bluePhoto.buffer.toString("base64") });
  expect(await readPhoto(agent, item)).toEqual(bluePhoto.buffer);
  expect(await use(agent, "confirm_sighting", { item, version })).toMatchObject({ lastChecked: expect.any(String), version });
  await use(agent, "update_item", { item, version, weightGrams: 100, condition: "good" });
  const added = await use(agent, "add_item", { space, name: "Example helmet", count: 2 });
  expect(added).toMatchObject({ owner: "Example Club", holder: null });
  expect(await refusal(agent, "add_item", { space, name: "Example fin", heldByOwner: true })).toContain("Only a person can have an item");
  await use(agent, "add_kit", { space, name: "Example winter kit", items: [item, added.id] });
  await use(agent, "update_kit", { kit, version: "", name: "Example summer kit", items: [item] });
  await use(agent, "update_note", { note, version: "", lender: "Example lender", gear: "Example long rope" });
  const cysClub = await (await cy.get(club)).text();
  expect(cysClub).toContain("200 g known, 2 weights missing");
  expect(cysClub.match(/<li>/g)).toHaveLength(2);
  expect(await (await cy.get(`${club}/kits`)).text()).toMatch(/Example summer kit.*Example winter kit/s);
  expect(await (await cy.get(`${club}/notes`)).text()).toContain("Example long rope");

  const { version: current } = await use(agent, "read_item", { item });
  const [person] = people;
  for (const [tool, input] of [
    ["list_members", { space: idOf(others) }],
    ["grant_access", { space: idOf(others), person, role: "contributor" }],
    ["revoke_access", { space: idOf(others), person }],
    ["correct_owner", { item: idOf(drill), version: "", owner: space }],
    ["correct_owner", { item: idOf(lamp), version: "", owner: space }],
  ] as const) {
    expect(await refusal(agent, tool, input), tool).toBe("There is nothing here that you can see.");
  }
  for (const owner of [idOf(others), ...people, await personalCode(dia), space, "guess"]) {
    expect(await refusal(agent, "correct_owner", { item, version: current, owner })).toBe("Choose another association that you administer.");
  }
  for (const own of ["list_members", "grant_access"]) {
    const input = own === "grant_access" ? { person, role: "contributor" } : {};
    expect(await refusal(agent, own, { space: await personalCode(dia), ...input })).toContain("Only an administrator");
  }
  expect(await refusal(agent, "grant_access", { space, person: "guess", role: "contributor" })).toContain("Nobody here has this code.");
  expect(await refusal(agent, "revoke_access", { space, person })).toContain("has no access");
  expect(await openRequests(dia)).toEqual([]);
  expect([await recordsOf(bo, Object.keys(before[0])), await recordsOf(cy, Object.keys(before[1]))]).toEqual(before);
});
