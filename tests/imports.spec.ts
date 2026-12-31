import { readFileSync, writeFileSync } from "node:fs";
import type { APIRequestContext, APIResponse, Page, TestInfo } from "@playwright/test";
import { clientOf, idOf, readPhoto, use } from "./support/agent.ts";
import {
  addItemDirectly,
  addSpace,
  choosePhoto,
  expect,
  expectColour,
  fact,
  giveAccess,
  hiddenFields,
  importDirectly,
  itemEntry,
  lendDirectly,
  openForm,
  permitDirectly,
  personalCode,
  recordsOf,
  redPhoto,
  signIn,
  test,
  upload,
} from "./support/test.ts";

/** Twelve different items. The last two have no weight. */
const twelve = `name,weight_grams,distinction,condition,location
Example lamp,100,,good,Example shed
Example stove,100,,good,Example shed
Example pot,100,2 l,good,Example shed
Example pot,100,4 l,good,Example shed
Example drill,100,,worn,Example shed
Example hammer,100,,good,Example shed
Example helmet,100,,good,Example shed
Example sling,100,60 cm,good,Example shed
Example sling,100,120 cm,good,Example shed
Example pulley,100,,good,Example shed
Example rope,,40 m,good,Example shed
Example sack,,,,
`;

/** A clear match, a new item and one that may be either of the club's ropes. */
const mixedList = `name,weight_grams,distinction,condition,price
Example drill,3000,,good,80
Example lamp,100,,good,20
Example rope,,,good,120
`;

/** Writes the list to a disposable file and returns its path. */
function listFile(info: TestInfo, list: string) {
  const path = info.outputPath("list.csv");
  writeFileSync(path, list);
  return path;
}

async function openPreview(page: Page, inventory: string, file: string) {
  await page.goto(inventory);
  await page.getByRole("link", { name: "Import a list" }).click();
  await page.getByLabel("List").setInputFiles(file);
  await page.getByRole("button", { name: "Preview" }).click();
}

/** Sends the form of the preview with these choices. */
async function applyDirectly(person: APIRequestContext, preview: APIResponse, choices: { resolve?: string[]; replace?: string[] }) {
  const form = new URLSearchParams(hiddenFields(await preview.text()));
  for (const [row, item] of (choices.resolve ?? []).map((choice) => choice.split(" "))) form.append(`resolve-${row}`, item);
  for (const choice of choices.replace ?? []) form.append("replace[]", choice);
  const headers = { "content-type": "application/x-www-form-urlencoded" };
  return person.post(new URL(preview.url()).pathname, { data: form.toString(), headers });
}

const group = (page: Page, name: string) => page.getByRole("region", { name });

test("Dia sees which rows are new, matching or uncertain before anything is saved, and cancels", async ({ page, app, cy, dia }, info) => {
  const club = await addSpace(app, "association", "Example Club", dia);
  await giveAccess(dia, club, cy);
  const drill = await addItemDirectly(dia, { name: "Example drill", weight: "2900", condition: "worn" }, undefined, club);
  for (const distinction of ["40 m", "60 m"]) await addItemDirectly(dia, { name: "Example rope", distinction }, undefined, club);
  await addItemDirectly(dia, { name: "Example lamp" });
  const before = await recordsOf(dia, ["/", club, drill]);
  await signIn(page, "Dia");

  await openPreview(page, club, listFile(info, mixedList));

  await expect(page.getByRole("heading", { name: "Import into Example Club" })).toBeVisible();
  await expect(page.getByText("Nothing is saved yet")).toBeVisible();
  await expect(page.getByText("Not imported: price")).toBeVisible();
  await expect(group(page, "New (1)").getByRole("listitem")).toHaveText([/Row 3.*Example lamp/]);
  const matching = group(page, "Matching (1)").getByRole("listitem");
  await expect(matching).toHaveText([/Row 2.*Example drill/]);
  await expect(matching.getByRole("checkbox", { name: "Replace the weight 2900 g with 3000 g" })).not.toBeChecked();
  await expect(matching.getByRole("checkbox", { name: "Replace the condition Worn with Good" })).not.toBeChecked();
  const uncertain = group(page, "Uncertain (1)");
  await expect(uncertain).toContainText("Row 4");
  const choices = await uncertain.getByRole("group", { name: "What to do with row 4" }).locator("label").allTextContents();
  expect(choices.sort()).toEqual(["Add it as a new item", "It is Example rope, 40 m · Unknown weight", "It is Example rope, 60 m · Unknown weight", "Leave it out for now"]);
  expect(await recordsOf(dia, Object.keys(before))).toEqual(before);

  const preview = new URL(page.url()).pathname;
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByRole("heading", { name: "Example Club" })).toBeVisible();
  expect(await recordsOf(dia, Object.keys(before))).toEqual(before);
  expect((await dia.get(preview)).status()).toBe(404);
});

test("on a phone, Ada can tell two similar ropes apart in the preview, choose either and lose nothing", async ({ page, ada }, info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const known = { name: "Example rope", condition: "good", location: "Example Shed" };
  const ropes = [
    await addItemDirectly(ada, { ...known, distinction: "40 m static" }),
    await addItemDirectly(ada, { ...known, distinction: "60 m dynamic", weight: "3900" }, redPhoto),
  ];
  const before = await recordsOf(ada, ["/", ...ropes]);
  await signIn(page, "Ada");
  const file = listFile(info, "name,weight_grams,condition,location\nExample rope,3600,good,Example Van\n");
  await openPreview(page, "/", file);

  await expect(group(page, "Uncertain (1)")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  const choices = group(page, "Uncertain (1)").getByRole("radio");
  await expect(choices).toHaveCount(4);
  for (const name of ["Leave it out for now", /40 m static/, /60 m dynamic/, "Add it as a new item"]) {
    const choice = page.locator("label", { has: page.getByRole("radio", { name }) });
    const { x, width } = (await choice.boundingBox())!;
    expect(x).toBeGreaterThanOrEqual(0);
    expect(x + width).toBeLessThanOrEqual(390);
    expect(await choice.evaluate((label) => label.scrollWidth <= label.clientWidth && label.scrollHeight <= label.clientHeight)).toBe(true);
    await choice.tap();
    await expect(choices.and(page.locator(":checked"))).toHaveAccessibleName(name);
  }
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByRole("heading", { name: "Ada's inventory" })).toBeVisible();
  expect(await recordsOf(ada, Object.keys(before))).toEqual(before);

  await openPreview(page, "/", file);
  await page.getByRole("radio", { name: /60 m dynamic/ }).check();
  await page.getByRole("button", { name: "Import", exact: true }).click();
  await expect(page.getByRole("listitem")).toHaveCount(2);
  expect(await recordsOf(ada, Object.keys(before))).toEqual(before);
});

for (const [person, isClub] of [["Dia", true], ["Ada", false]] as const) {
  test(`${person} imports 12 items, adds a photo and a detail, and importing the same list again changes nothing`, async ({
    page,
    app,
    ada,
    dia,
  }, info) => {
    const owner = isClub ? dia : ada;
    const club = await addSpace(app, "association", "Example Club", dia);
    await addItemDirectly(dia, { name: "Example lamp" }, undefined, isClub ? undefined : club);
    const [inventory, elsewhere] = isClub ? [club, "/"] : ["/", club];
    const others = await recordsOf(dia, [elsewhere]);
    const file = listFile(info, twelve);
    await signIn(page, person);

    await openPreview(page, inventory, file);
    await expect(group(page, "New (12)").getByRole("listitem")).toHaveCount(12);
    await page.getByRole("button", { name: "Import", exact: true }).click();
    await expect(page.getByRole("heading", { name: isClub ? "Example Club" : "Ada's inventory" })).toBeVisible();
    await expect(page.getByText("1000 g known, 2 weights missing")).toBeVisible();
    await expect(page.getByRole("listitem")).toHaveCount(12);

    await page.getByRole("link", { name: "Example lamp" }).click();
    await choosePhoto(page, redPhoto);
    await page.getByRole("button", { name: "Save changes" }).click();
    await expectColour(page.getByRole("img", { name: "Photo of Example lamp" }), "red");
    const lamp = idOf(page.url());
    const agent = await clientOf(app, owner);
    const space = isClub ? idOf(club) : await personalCode(ada);
    const { items } = await use(agent, "list_items", { space });
    const rope = items.find(({ name }: { name: string }) => name === "Example rope");
    expect(rope).toMatchObject({ count: 1, distinction: "40 m", condition: "good", location: "Example shed", weightGrams: null });
    // Both are what a row is recognized by when nothing was imported before.
    await use(agent, "update_item", { item: rope.id, version: rope.version, name: "Example long rope", distinction: "40 m, dynamic" });

    await openPreview(page, inventory, file);
    await expect(group(page, "New (0)").getByRole("listitem")).toHaveCount(0);
    await expect(group(page, "Matching (12)").getByRole("listitem")).toHaveCount(12);
    await expect(group(page, "Uncertain (0)").getByRole("listitem")).toHaveCount(0);
    await expect(page.getByRole("checkbox")).toHaveCount(2);
    await page.getByRole("button", { name: "Import", exact: true }).click();
    await expect(page.getByText("1000 g known, 2 weights missing")).toBeVisible();
    await expect(page.getByRole("listitem")).toHaveCount(12);
    await page.goto(`/items/${lamp}`);
    await expectColour(page.getByRole("img", { name: "Photo of Example lamp" }), "red");
    await page.goto(`/items/${rope.id}`);
    await expect(page.getByRole("heading", { name: "Example long rope" })).toBeVisible();
    await expect(fact(page, "Sets it apart")).toHaveText("40 m, dynamic");

    const reopened = await clientOf(app, owner);
    expect(await use(reopened, "list_items", { space })).toMatchObject({ knownGrams: 1000, missingWeights: 2, items: { length: 12 } });
    expect((await readPhoto(reopened, lamp)).length).toBeGreaterThan(0);
    expect(readFileSync(file, "utf8")).toBe(twelve);
    expect(await recordsOf(dia, [elsewhere])).toEqual(others);
  });
}

test("a mixed import saves the new item and keeps a live value, which only a separate choice replaces", async ({ page, app, dia }, info) => {
  const club = await addSpace(app, "association", "Example Club", dia);
  const drill = await addItemDirectly(dia, { name: "Example drill", weight: "2900", condition: "worn", location: "Example van" }, redPhoto, club);
  const rope = await addItemDirectly(dia, { name: "Example rope", distinction: "60 m" }, undefined, club);
  const file = listFile(info, mixedList);
  await signIn(page, "Dia");
  const apply = () => page.getByRole("button", { name: "Import", exact: true }).click();

  await openPreview(page, club, file);
  await apply();
  await expect(page.getByRole("listitem")).toHaveText([/Example drill.*2900 g/, /Example lamp.*100 g/, /Example rope/]);
  await page.goto(drill);
  await expect(fact(page, "Condition")).toHaveText("Worn");

  await openPreview(page, club, file);
  await expect(group(page, "Matching (2)").getByRole("listitem")).toHaveText([/Row 2/, /Row 3/]);
  await page.getByRole("checkbox", { name: "Replace the weight 2900 g with 3000 g" }).check();
  await page.getByRole("radio", { name: "It is Example rope, 60 m · Unknown weight" }).check();
  await apply();
  await expect(page.getByRole("listitem")).toHaveCount(3);
  await page.goto(drill);
  await expect(fact(page, "Weight")).toHaveText("3000 g");
  await expect(fact(page, "Condition")).toHaveText("Worn");
  await expect(fact(page, "Location")).toHaveText("Example van");
  await expectColour(page.getByRole("img", { name: "Photo of Example drill" }), "red");
  await page.goto(rope);
  await expect(fact(page, "Condition")).toHaveText("Unknown");

  await openPreview(page, club, file);
  await expect(group(page, "Matching (3)").getByRole("checkbox")).toHaveCount(2);
  await expect(page.getByRole("checkbox", { name: "Replace the condition Unknown with Good" })).toBeVisible();
  await expect(group(page, "Uncertain (0)")).toBeVisible();
});

test("of imports sent at once only one is saved, and one that was previewed before that changes nothing", async ({ ada }) => {
  const previews = [await upload(ada, "", "name\nExample lamp\n"), await upload(ada, "", "name\nExample lamp\n")];
  const forms = await Promise.all(previews.map(async (preview) => ({ path: new URL(preview.url()).pathname, form: hiddenFields(await preview.text()) })));

  const answers = await Promise.all([...forms, ...forms].map(({ path, form }) => ada.post(path, { form })));
  expect(answers.filter((answer) => answer.status() === 200)).toHaveLength(1);
  expect((await (await ada.get("/")).text()).match(/<li>/g)).toHaveLength(1);

  const saved = new URL(answers.find((answer) => answer.status() === 200)!.url());
  expect(saved.pathname).toBe("/");
  const open = await Promise.all(forms.map(async ({ path }) => (await ada.get(path)).status()));
  expect(open.sort()).toEqual([200, 404]);
  const outdated = forms[(await ada.get(forms[0].path)).status() === 200 ? 0 : 1];
  const late = await ada.post(outdated.path, { form: outdated.form });
  expect(late.status()).toBe(409);
  expect(await late.text()).toMatch(/because the inventory changed after the preview.*Matching \(1\)/s);
  expect((await (await ada.get("/")).text()).match(/<li>/g)).toHaveLength(1);
});

test("what cannot be told apart stays uncertain and choices that the preview does not offer change nothing", async ({ app, ada, dia }) => {
  const [club, right] = [await addSpace(app, "association", "Example Club", dia), await addSpace(app, "association", "Example Ski Club", dia)];
  const lamp = await addItemDirectly(ada, { name: "Example lamp" });
  await importDirectly(dia, club, "name,distinction\nExample ski,\nExample sling,60 cm\n");
  const items = [...(await (await dia.get(club)).text()).matchAll(/href="(\/items\/[\da-f-]{36})"/g)].map(([, path]) => path);
  const [ski, sling] = items;
  // The item of one row belongs to another club now, and that of the other looks like another row.
  await dia.post(`${ski}/owner`, { form: { ...(await openForm(dia, ski)), owner: idOf(right) } });
  await dia.post(sling, { form: { ...(await openForm(dia, sling)), ...itemEntry({ name: "Example sling", distinction: "120 cm" }) } });
  const helmet = await addItemDirectly(dia, { name: "Example red helmet" }, undefined, club);
  const list = "name,distinction\nExample ski,\nExample sling,60 cm\nexample  SLING,120 cm\nExample helmet,red\nExample tent,\nExample tent,\nExample lamp,\n";
  const paths = [club, right, sling, helmet];
  const before = await recordsOf(dia, paths);

  const preview = await upload(dia, club, list);
  const shown = await preview.text();
  expect(shown).toMatch(/New \(1\).*Row 8.*Matching \(1\).*Row 3.*Uncertain \(5\).*Row 2.*Row 4.*Row 5.*Row 6.*Row 7/s);
  expect(shown).toMatch(/Row 2.*its item is no longer in this inventory.*Row 4.*matches another row.*Row 5.*may be gear.*It is Example red helmet.*Row 6.*more than one row like this/s);
  expect(shown).not.toContain("Example Ski Club");
  expect(shown).not.toContain(idOf(ski));

  const { version } = hiddenFields(shown);
  const choicesNotOffered: Record<string, string>[] = [
    { "resolve-2": idOf(ski) },
    { "resolve-5": idOf(sling) },
    { "resolve-5": idOf(lamp) },
    { "resolve-3": "new" },
    { "resolve-99": "new" },
    { "replace[]": "3 weightGrams" },
    { "replace[]": "3 owner_id" },
    { version: "" },
  ];
  for (const choices of choicesNotOffered) {
    const refused = await dia.post(new URL(preview.url()).pathname, { form: { version, ...choices } });
    expect(refused.status()).toBe(409);
    expect(await refused.text()).toContain("Nothing was imported");
  }
  expect(await recordsOf(dia, paths)).toEqual(before);

  expect((await applyDirectly(dia, preview, { resolve: ["6 new", "7 new"] })).status()).toBe(200);
  const inventory = await (await dia.get(club)).text();
  expect(inventory.match(/<li>/g)).toHaveLength(5);
  expect((await (await upload(dia, club, list)).text())).toMatch(/New \(0\).*Matching \(4\).*Uncertain \(3\)/s);
});

test("a listed count replaces the live one only while no more pieces are away", async ({ ada, bo }) => {
  const slings = await addItemDirectly(ada, { name: "Example sling", count: "6" });
  await lendDirectly(ada, slings, { name: "Fay" }, "3");
  await permitDirectly(ada, slings, bo);
  const replaceWith = async (count: number) => {
    const preview = await upload(ada, "", `name;count\nExample sling;${count}\n`);
    const { version } = hiddenFields(await preview.text());
    return ada.post(new URL(preview.url()).pathname, { form: { version, "replace[]": "2 count" } });
  };

  const refused = await replaceWith(2);
  expect(refused.status()).toBe(409);
  expect(await refused.text()).toContain("Row 2: 3 pieces are lent or in a stash");
  const permission = `/gear/${idOf(slings)}/permission`;
  expect(await (await ada.get(permission)).text()).toContain("Bo");
  expect((await replaceWith(4)).status()).toBe(200);
  // It was for all three pieces that were on hand.
  expect(await (await ada.get(permission)).text()).not.toContain("Bo");
  expect(await (await ada.get(slings)).text()).toMatch(/<dt>Count<\/dt><dd>4/);
});

test("importing a large list again keeps its distinct count", async ({ ada }) => {
  const rows = Array.from({ length: 2_000 }, (_, index) => `"Example gear, ""no. ${index + 1}""";${index % 10 === 0 ? "" : 100};good`);
  const list = ["\uFEFFName;Weight_grams;Condition", ...rows, ";;", ""].join("\r\n");

  for (const groups of [/New \(2000\).*Matching \(0\)/s, /New \(0\).*Matching \(2000\)/s]) {
    expect(await importDirectly(ada, "", list)).toMatch(groups);
    const inventory = await (await ada.get("/")).text();
    expect(inventory).toContain("180000 g known, 200 weights missing");
    expect(inventory.match(/<li>/g)).toHaveLength(2_000);
    expect(inventory).toContain("Example gear, &quot;no. 2000&quot;");
  }
});

test("a malformed list is refused without repeating it or changing anything", async ({ app, ada }) => {
  await addItemDirectly(ada, { name: "Example lamp" });
  const before = await recordsOf(ada, ["/"]);
  const earlier = app.log().length;

  for (const [list, problem] of [
    ["", "one of them has to be name"],
    ["secret,weight_grams\nsecret,100\n", "one of them has to be name"],
    ["name,name\nsecret,secret\n", "the same title twice"],
    ["name\n", "The list has no items"],
    ['name,count\n"secret,1\n', "cannot read this file"],
    ['name,count\n"secret"secret,1\n', "cannot read this file"],
    [Buffer.from("name\nsecret \xe8\n", "latin1"), "cannot read this file"],
    ["name,count\nExample tent,1\nsecret\nsecret,1,1\n", "Row 3, 4: It has more or fewer columns"],
    ["name,weight_grams\nExample tent,0\nExample stove,100\nsecret,secret\n", "Row 2, 4: Give the weight in whole grams"],
    ["name,count\nsecret,0\n", "Row 2: Give the number of pieces"],
    ["name,condition\nsecret,secret\n", "Row 2: Choose one of the listed conditions"],
    [`name,location\n,secret\nsecret,${"secret".repeat(40)}\n`, "Row 2: Give the item a name of up to 200 characters. Row 3: Describe where"],
    [`name\n${"secret\n".repeat(2_001)}`, "more than 2000 items"],
    ["secret".repeat(100_000), "more than 500000 characters"],
  ] as const) {
    const refused = await upload(ada, "", list);
    expect(refused.status()).toBe(400);
    const text = await refused.text();
    expect(text).toContain(problem);
    expect(text).not.toContain("secret");
  }
  const withoutFile = await ada.post("/imports", { form: await openForm(ada, "/imports/new") });
  expect(withoutFile.status()).toBe(400);
  expect(await recordsOf(ada, ["/"])).toEqual(before);
  expect(app.log().slice(earlier)).not.toMatch(/secret|Example/);
});

test("only who manages an inventory can preview against it or import into it, until that ends", async ({ page, app, ada, bo, cy, dia, request }) => {
  const club = await addSpace(app, "association", "Example Club", dia);
  const others = await addSpace(app, "association", "Example Ski Club", bo);
  await giveAccess(dia, club, cy);
  await addItemDirectly(dia, { name: "Example drill", weight: "2900" }, undefined, club);
  await addItemDirectly(ada, { name: "Example drill", weight: "2800" });
  const list = "name,weight_grams\nExample drill,3000\n";
  const [clubs, adas] = [await openForm(dia, `${club}/imports/new`), await openForm(ada, "/imports/new")];
  const open = async (person: APIRequestContext, inventory: string) => {
    const preview = await upload(person, inventory, list);
    return { path: new URL(preview.url()).pathname, form: { ...hiddenFields(await preview.text()), "replace[]": "2 weightGrams" } };
  };
  const [clubImport, adasImport] = [await open(dia, club), await open(ada, "")];
  const before = [await recordsOf(dia, [club]), await recordsOf(ada, ["/"])];

  const file = { name: "list.csv", mimeType: "text/csv", buffer: Buffer.from(list) };
  const signedOut = { headers: { origin: app.url, cookie: "__Host-session=guess" } };
  for (const [visitor, options, fields, statuses] of [
    [cy, {}, clubs, [403, 403]],
    [bo, {}, clubs, [404, 409]],
    [ada, {}, clubs, [404, 409]],
    [bo, {}, adas, [404, 409]],
    [dia, {}, adas, [404, 409]],
    [request, signedOut, clubs, [401, 401]],
    [request, signedOut, adas, [401, 401]],
  ] as const) {
    const answers = [
      await visitor.get(`/spaces/${fields.owner}/imports/new`, options),
      await visitor.post("/imports", { ...options, multipart: { ...fields, id: crypto.randomUUID(), list: file } }),
    ];
    expect(answers.map((answer) => answer.status())).toEqual(statuses);
    for (const answer of answers) expect(await answer.text()).not.toMatch(/Example|2900|2800/);
  }
  for (const { path, form } of [clubImport, adasImport]) {
    for (const [visitor, options, status] of [[bo, {}, 404], [cy, {}, 404], [request, signedOut, 401]] as const) {
      for (const answer of [
        await visitor.get(path, options),
        await visitor.post(path, { ...options, form }),
        await visitor.post(`${path}/cancel`, options),
      ]) {
        expect(answer.status()).toBe(status);
        expect(await answer.text()).not.toMatch(/Example|2900|2800/);
      }
    }
  }
  expect(await (await cy.get(club)).text()).not.toContain("Import a list");
  expect(await (await bo.get(others)).text()).toContain("Import a list");
  // What Bo previews against his own club never comes from the others.
  expect(await (await upload(bo, others, list)).text()).toMatch(/New \(1\).*Matching \(0\).*Uncertain \(0\)/s);
  expect([await recordsOf(dia, [club]), await recordsOf(ada, ["/"])]).toEqual(before);

  await giveAccess(dia, club, bo, "administrator");
  const diasCode = await personalCode(dia);
  await signIn(page, "Dia");
  for (const end of [
    () => bo.post(`${club}/access/revoke`, { form: { person: diasCode } }),
    () => giveAccess(bo, club, dia, "contributor"),
  ]) {
    await page.goto((await open(dia, club)).path);
    const preview = page.url();
    await page.getByRole("checkbox", { name: "Replace the weight 2900 g with 3000 g" }).check();
    await end();
    await page.getByRole("button", { name: "Import", exact: true }).click();
    await expect(page.getByText("This import is no longer open.")).toBeVisible();
    await expect(page.locator("body")).not.toContainText(/Example|2900/);
    // It does not come back with the access.
    await giveAccess(bo, club, dia, "administrator");
    expect((await dia.get(preview)).status()).toBe(404);
    expect(await (await bo.get(club)).text()).toContain("2900 g known");
  }
  expect((await ada.post(adasImport.path, { form: adasImport.form })).status()).toBe(200);
  expect(await (await ada.get("/")).text()).toContain("3000 g known");
});

test("rows that differ only in details match the items that they became, however the list is sorted or cut", async ({ ada }) => {
  const [good, worn, mat] = ["Example tent,1000,good\n", "Example tent,2000,worn\n", "Example mat,500,good\n"];
  const preview = (rows: string) => upload(ada, "", `name,weight_grams,condition\n${rows}`);
  const added = await applyDirectly(ada, await preview(good + worn + mat + mat), { resolve: ["2 new", "3 new", "4 new", "5 new"] });
  expect(added.status()).toBe(200);

  for (const rows of [worn + good, worn, good]) {
    const shown = await (await preview(rows)).text();
    expect(shown).toMatch(/New \(0\).*Uncertain \(0\)/s);
    expect(shown).not.toContain("Replace the");
  }
  const changed = "Example tent,1500,good\n";
  expect(await (await preview(changed + worn)).text()).toMatch(/Matching \(1\).*Row 3.*Uncertain \(1\).*Row 2.*It is Example tent/s);
  expect(await (await preview(changed)).text()).toMatch(/Matching \(0\).*Uncertain \(1\).*Row 2.*It is Example tent.*It is Example tent/s);

  // Either mat may be the one that is gone from the list, until someone says which.
  const cut = await preview(mat);
  const [, first] = (await cut.text()).match(/Uncertain \(1\).*?name="resolve-2" value="([\da-f-]{36})"/s)!;
  expect((await applyDirectly(ada, cut, { resolve: [`2 ${first}`] })).status()).toBe(200);
  expect(await (await preview(mat)).text()).toMatch(/Matching \(1\).*Uncertain \(0\)/s);
  expect(await (await preview(mat + mat)).text()).toMatch(/Matching \(2\).*Uncertain \(0\)/s);
  expect((await (await ada.get("/")).text()).match(/<li>/g)).toHaveLength(4);
});

test("an item that two rows of the list have stood for is matched to neither until someone decides", async ({ ada }) => {
  const preview = (rows: string) => upload(ada, "", `name,distinction\n${rows}`);
  await importDirectly(ada, "", "name,distinction\nExample rope,\n");
  const [, path] = (await (await ada.get("/")).text()).match(/href="(\/items\/[\da-f-]{36})"/)!;
  const rope = idOf(path);
  expect((await applyDirectly(ada, await preview("Example rope,60 m\n"), { resolve: [`2 ${rope}`] })).status()).toBe(200);
  await ada.post(path, { form: { ...(await openForm(ada, path)), ...itemEntry({ name: "Example long line" }) } });

  const both = await preview("Example rope,\nExample rope,60 m\n");
  const offers = new RegExp(`Matching \\(0\\).*Uncertain \\(2\\).*name="resolve-2" value="${rope}".*name="resolve-3" value="${rope}"`, "s");
  expect(await both.text()).toMatch(offers);
  expect((await applyDirectly(ada, both, { resolve: ["2 new", `3 ${rope}`] })).status()).toBe(200);

  const again = await (await preview("Example rope,\nExample rope,60 m\n")).text();
  expect(again).toMatch(new RegExp(`Matching \\(2\\).*Row 3.*href="/items/${rope}".*Uncertain \\(0\\)`, "s"));
  expect((await (await ada.get("/")).text()).match(/<li>/g)).toHaveLength(2);
});

test("a refused import keeps what was chosen, unless the preview has changed", async ({ page, ada }) => {
  const slings = await addItemDirectly(ada, { name: "Example sling", count: "6", weight: "90" });
  await lendDirectly(ada, slings, { name: "Fay" }, "3");
  await addItemDirectly(ada, { name: "Example rope", distinction: "60 m" });
  await signIn(page, "Ada");
  const preview = await upload(ada, "", "name,count,weight_grams\nExample sling,2,100\nExample rope,,\n");
  await page.goto(new URL(preview.url()).pathname);
  const [count, weight] = [page.getByRole("checkbox", { name: "Replace the count" }), page.getByRole("checkbox", { name: "Replace the weight" })];
  const chosen = page.getByRole("group", { name: "What to do with row 3" }).locator("label:has(:checked)");
  const apply = () => page.getByRole("button", { name: "Import", exact: true }).click();
  await count.check();
  await weight.check();
  await page.getByRole("radio", { name: "It is Example rope, 60 m" }).check();

  await apply();
  await expect(page.getByRole("alert")).toContainText("Row 2: 3 pieces are lent or in a stash");
  await expect(count).toBeChecked();
  await expect(weight).toBeChecked();
  await expect(chosen).toContainText("It is Example rope, 60 m");

  // Nobody has seen yet that this weight would be replaced.
  await ada.post(slings, { form: { ...(await openForm(ada, slings)), ...itemEntry({ name: "Example sling", count: "6", weight: "95" }) } });
  await count.uncheck();
  await apply();
  await expect(page.getByRole("alert")).toContainText("the inventory changed after the preview");
  await expect(page.getByRole("checkbox", { name: "Replace the weight 95 g with 100 g" })).not.toBeChecked();
  await expect(chosen).toHaveText("Leave it out for now");
});

test("the items that an uncertain row may be can be told apart by their facts", async ({ ada }) => {
  const rope = { name: "Example rope", distinction: "60 m", weight: "3600" };
  await addItemDirectly(ada, { ...rope, condition: "good", location: "Example shed" });
  await addItemDirectly(ada, { ...rope, condition: "worn", count: "2" });

  const shown = await (await upload(ada, "", "name,distinction\nExample rope,60 m\n")).text();
  const choices = [...shown.matchAll(/<span>(It is [^<]*)</g)].map(([, text]) => text);
  expect(choices.sort()).toEqual([
    "It is Example rope, 2 pieces · 60 m · Worn · 7200 g",
    "It is Example rope, 60 m · Good · Example shed · 3600 g",
  ]);
});

test("small differences in spelling do not make gear that is already here new", async ({ ada }) => {
  await addItemDirectly(ada, { name: "Example rope", distinction: "60 m" });
  await addItemDirectly(ada, { name: "Example caff\u00e8" });
  const shown = await (await upload(ada, "", "name\nExample rope 60m\nExample caffe\u0300\n")).text();
  expect(shown).toMatch(/New \(0\).*Matching \(1\).*Row 3.*Uncertain \(1\).*Row 2.*It is Example rope, 60 m/s);
});

test("a semicolon in a title does not change what separates the columns", async ({ ada }) => {
  for (const title of ['"notes; remarks"', "notes; remarks"]) {
    const shown = await (await upload(ada, "", `name,count,${title}\nExample lamp,2,old\n`)).text();
    expect(shown).toMatch(/Not imported: notes; remarks.*New \(1\).*Row 2.*Example lamp.*2 pieces/s);
  }
});
