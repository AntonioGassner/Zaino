import { addItemDirectly, addNoteDirectly, addSpace, expect, giveAccess, openForm, recordsOf, signIn, test } from "./support/test.ts";

test("Ada records a private lender note, corrects it and reads it again", async ({ page }) => {
  await signIn(page, "Ada");
  await page.getByRole("link", { name: "Lender notes" }).click();
  await expect(page.getByText("No notes yet")).toBeVisible();
  await expect(page.getByText("Only you can read these notes.")).toBeVisible();
  await page.getByLabel("Whom to ask").fill("Example lender");
  await page.getByLabel("What they may lend").fill("60 m rope");
  await page.getByRole("button", { name: "Add note" }).click();
  await expect(page.getByRole("listitem")).toHaveText(["Example lender60 m rope"]);

  await page.getByRole("link", { name: "Example lender" }).click();
  await page.getByLabel("What they may lend").fill("60 m rope and a drill");
  await page.getByRole("button", { name: "Save changes" }).click();

  await expect(page.getByRole("listitem")).toHaveText(["Example lender60 m rope and a drill"]);
});

test("Cy reads Dia's association lender note, and no kind of note changes any gear", async ({ page, app, cy, dia }) => {
  const club = await addSpace(app, "association", "Example Club", dia);
  await giveAccess(dia, club, cy);
  const known = { name: "Example rope", condition: "good", location: "Example shed" };
  const gear = [
    await addItemDirectly(dia, known, undefined, club),
    await addItemDirectly(dia, { ...known, holder: "owner" }),
    club,
    "/",
  ];
  const before = await recordsOf(dia, gear);
  expect(before[gear[1]]).toContain("<dt>Availability</dt><dd>Available</dd>");
  await signIn(page, "Dia");
  for (const start of [club, "/"]) {
    await page.goto(start);
    await page.getByRole("link", { name: "Lender notes" }).click();
    await page.getByLabel("Whom to ask").fill("Example lender");
    await page.getByLabel("What they may lend").fill(start === club ? "Example rope" : "Example private drill");
    await page.getByRole("button", { name: "Add note" }).click();
    await expect(page.getByRole("listitem")).toHaveCount(1);
  }
  expect(await recordsOf(dia, gear)).toEqual(before);

  await page.goto("/");
  await page.getByRole("button", { name: "Sign out" }).click();
  await signIn(page, "Cy");
  await page.goto(club);
  await page.getByRole("link", { name: "Lender notes" }).click();
  await expect(page.getByText("Everyone with access to Example Club can read these notes.")).toBeVisible();
  await expect(page.getByRole("listitem")).toHaveText(["Example lenderExample rope"]);
  await expect(page.getByRole("button", { name: "Add note" })).toHaveCount(0);
  await page.goto("/notes");
  await expect(page.getByText("No notes yet")).toBeVisible();
});

test("neither Bo, a signed-out caller nor a contributor can change a note, and only a member can read it", async ({
  app,
  ada,
  bo,
  cy,
  dia,
  request,
}) => {
  const club = await addSpace(app, "association", "Example Club", dia);
  await giveAccess(dia, club, cy);
  await addSpace(app, "association", "Another Club", bo);
  const private_ = await addNoteDirectly(ada, "Example private rope");
  const shared = await addNoteDirectly(dia, "Example club rope", club);
  const before = [await recordsOf(ada, ["/notes", private_]), await recordsOf(dia, [`${club}/notes`, shared])];
  const signedOut = { headers: { origin: app.url, cookie: "__Host-session=guess" } };
  const taken = { lender: "Taken", gear: "Taken", seen: "", change: crypto.randomUUID() };

  for (const [person, options, statuses] of [
    [bo, {}, [404, 404]],
    [request, signedOut, [401, 401]],
    [cy, {}, [404, 403]],
    [dia, {}, [404, 200]],
  ] as const) {
    for (const [note, status] of [[private_, statuses[0]], [shared, statuses[1]]] as const) {
      if (status === 200) continue;
      for (const refusal of [await person.get(note, options), await person.post(note, { ...options, form: taken })]) {
        expect(refusal.status()).toBe(status);
        expect(await refusal.text()).not.toMatch(/Ada|Example/);
      }
    }
  }
  for (const [person, options, status] of [[bo, {}, 404], [request, signedOut, 401]] as const) {
    expect((await person.get(`${club}/notes`, options)).status()).toBe(status);
  }
  for (const [person, status] of [[bo, 409], [cy, 403]] as const) {
    const form = { ...taken, owner: club.replace("/spaces/", ""), id: crypto.randomUUID() };
    expect((await person.post("/notes", { form })).status()).toBe(status);
  }

  expect([await recordsOf(ada, ["/notes", private_]), await recordsOf(dia, [`${club}/notes`, shared])]).toEqual(before);
});

test("a note form that is incomplete or older than the note saves nothing, and one sent twice counts once", async ({ ada }) => {
  const note = await addNoteDirectly(ada, "Example rope");
  const opened = await openForm(ada, note);
  const entry = { lender: "Example lender", gear: "Example long rope" };

  for (const mistake of [{ lender: " " }, { gear: "" }, { gear: "x".repeat(201) }]) {
    expect((await ada.post(note, { form: { ...opened, ...entry, ...mistake } })).status()).toBe(400);
    const added = { ...(await openForm(ada, "/notes")), ...entry, ...mistake };
    expect((await ada.post("/notes", { form: added })).status()).toBe(400);
  }
  for (const _ of [1, 2]) expect((await ada.post(note, { form: { ...opened, ...entry } })).status()).toBe(200);
  const stale = await ada.post(note, { form: { ...opened, ...entry, gear: "Undone", change: crypto.randomUUID() } });
  expect(stale.status()).toBe(409);
  expect(await stale.text()).toContain("Example long rope");

  const added = { ...(await openForm(ada, "/notes")), lender: "Example neighbour", gear: "Example drill" };
  for (const _ of [1, 2]) await ada.post("/notes", { form: added });
  const notes = await (await ada.get("/notes")).text();
  expect(notes.match(/<li>/g)).toHaveLength(2);
  expect(notes).toMatch(/Example long rope.*Example drill/s);
});
