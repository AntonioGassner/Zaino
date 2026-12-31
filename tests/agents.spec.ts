import { once } from "node:events";
import { request as startRequest, type IncomingMessage } from "node:http";
import { text } from "node:stream/consumers";
import { alter } from "./support/app.ts";
import { agentKey, clientOf, openClient, readPhoto, recordCalls, refusal, use } from "./support/agent.ts";
import {
  addItemDirectly,
  addKitDirectly,
  addNoteDirectly,
  bluePhoto,
  expect,
  expectColour,
  fact,
  idOf,
  openForm,
  personalCode,
  recordsOf,
  redPhoto,
  signIn,
  test,
} from "./support/test.ts";

test("Ada connects an agent, which reads her phone edit and changes only the condition, until she disconnects it", async ({
  page,
  app,
  ada,
}) => {
  const lamp = await addItemDirectly(ada, { name: "Example lamp", condition: "good", holder: "owner" });
  await signIn(page, "Ada");
  await page.goto(lamp);
  await page.getByLabel("Where it is").fill("Example shelf");
  await page.getByRole("button", { name: "Save changes" }).click();
  await page.getByRole("button", { name: "I have just seen it" }).click();
  const lastChecked = await fact(page, "Last checked").getByRole("time").getAttribute("datetime");

  await page.getByRole("link", { name: "Inventory" }).click();
  await page.getByRole("link", { name: "Agents" }).click();
  await page.getByLabel("Name").fill("Example laptop");
  await page.getByRole("button", { name: "Connect" }).click();
  const agent = await openClient(app, await fact(page, "Key").innerText());

  const [own] = await use(agent, "list_spaces");
  expect(own).toEqual({ id: expect.any(String), kind: "personal", name: "Ada", role: "owner" });
  const read = await use(agent, "list_items", { space: own.id });
  expect(read).toEqual({
    knownGrams: 0,
    missingWeights: 1,
    items: [
      {
        id: idOf(lamp),
        owner: "Ada",
        name: "Example lamp",
        count: 1,
        weightGrams: null,
        supply: null,
        distinction: null,
        condition: "good",
        holder: "Ada",
        onHand: 1,
        heldCount: 1,
        usable: 1,
        loans: [],
        stored: [],
        withdrawals: [],
        location: "Example shelf",
        availability: "Available",
        lastChecked: lastChecked,
        hasPhoto: false,
        version: expect.any(String),
      },
    ],
  });
  const [item] = read.items;
  const changed = await use(agent, "change_condition", { item: item.id, version: item.version, condition: "worn" });
  expect(changed).toEqual({ ...item, condition: "worn", version: expect.any(String) });
  expect(changed.version).not.toBe(item.version);

  await page.goto(lamp);
  await expect(fact(page, "Condition")).toHaveText("Worn");
  await expect(fact(page, "Location")).toHaveText("Example shelf");
  await expect(fact(page, "Last recorded holder")).toHaveText("Ada");
  await expect(fact(page, "Last checked").getByRole("time")).toHaveAttribute("datetime", lastChecked!);

  await page.goto("/agents");
  await expect(page.getByRole("listitem")).toContainText(["Example laptop"]);
  await page.getByRole("button", { name: "Disconnect Example laptop" }).click();
  await expect(page.getByRole("listitem")).toHaveCount(0);
  await expect(use(agent, "list_spaces")).rejects.toThrow();
});

test("Ada's agent maintains her photos, kits and private notes, and her phone shows the changes", async ({ page, app, ada }) => {
  const slings = idOf(await addItemDirectly(ada, { name: "Example sling", count: "3", weight: "50", holder: "owner" }, redPhoto));
  const note = idOf(await addNoteDirectly(ada, "Example drill"));
  const agent = await clientOf(app, ada);
  const space = await personalCode(ada);
  expect(await readPhoto(agent, slings)).toEqual(redPhoto.buffer);

  const { version } = await use(agent, "read_item", { item: slings });
  const withPhoto = await use(agent, "set_photo", { item: slings, version, jpeg: bluePhoto.buffer.toString("base64") });
  expect(withPhoto).toMatchObject({ name: "Example sling", count: 3, weightGrams: 50, holder: "Ada", hasPhoto: true });
  const updated = await use(agent, "update_item", { item: slings, version: withPhoto.version, location: "Example shelf", condition: "good" });
  expect(updated).toEqual({ ...withPhoto, location: "Example shelf", condition: "good", availability: "Available", usable: 3, version: updated.version });
  const seen = await use(agent, "confirm_sighting", { item: slings, version: updated.version });
  expect(seen.lastChecked).not.toBeNull();
  const lamp = await use(agent, "add_item", { space, name: "Example lamp", weightGrams: 100, heldByOwner: true });
  expect(lamp).toMatchObject({ owner: "Ada", count: 1, weightGrams: 100, holder: "Ada", condition: null, hasPhoto: false });
  const kit = await use(agent, "add_kit", { space, name: "Example kit", items: [slings] });
  const split = await use(agent, "split_item", { item: slings, version: updated.version, pieces: 1, condition: "worn" });
  expect(split).toMatchObject({ name: "Example sling", count: 1, condition: "worn", location: "Example shelf", hasPhoto: true });
  const packed = await use(agent, "read_kit", { kit: kit.id });
  expect(packed).toMatchObject({ name: "Example kit", knownGrams: 150, missingWeights: 0 });
  await use(agent, "update_kit", { kit: kit.id, version: packed.version, name: "Example night kit", items: [slings, lamp.id] });
  expect(await use(agent, "list_kits", { space })).toEqual([{ id: kit.id, name: "Example night kit" }]);
  expect(await use(agent, "list_notes", { space })).toEqual([{ id: note, lender: "Example lender", gear: "Example drill", version: "" }]);
  await use(agent, "update_note", { note, version: "", lender: "Example lender", gear: "Example long rope" });
  await use(agent, "add_note", { space, lender: "Example neighbour", gear: "Example pot" });

  await signIn(page, "Ada");
  await expect(page.getByText("250 g known, 0 weights missing")).toBeVisible();
  await expect(page.getByRole("listitem")).toHaveText([/Example lamp100 g/, /Example sling.*(2 pieces · Good100 g|Worn50 g)/, /Example sling/]);
  await page.goto(`/items/${slings}`);
  await expectColour(page.getByRole("img", { name: "Photo of Example sling" }), "blue");
  await expect(fact(page, "Count")).toHaveText("2");
  await page.goto(`/kits/${kit.id}`);
  await expect(page.getByRole("heading", { name: "Example night kit" })).toBeVisible();
  await expect(page.getByRole("listitem")).toHaveText([/Example lamp/, /Example sling2 pieces/]);
  await page.goto("/notes");
  await expect(page.getByRole("listitem")).toHaveText(["Example lenderExample long rope", "Example neighbourExample pot"]);
});

test("Bo's agent neither reads nor changes Ada's records by their identifiers, whoever it claims to act for", async ({ app, ada, bo }) => {
  const item = await addItemDirectly(ada, { name: "Example sling", count: "3" }, redPhoto);
  const kit = await addKitDirectly(ada, "Example kit", [item]);
  const note = await addNoteDirectly(ada, "Example drill");
  const adas = await personalCode(ada);
  const bosPot = await addItemDirectly(bo, { name: "Bo's pot" });
  const before = await recordsOf(ada, ["/", "/kits", "/notes", item, kit, note]);
  const agent = await clientOf(app, bo);

  const calls = recordCalls({ space: adas, item: idOf(item), kit: idOf(kit), note: idOf(note) });
  for (const [tool, input] of calls) {
    expect(await refusal(agent, tool, input), tool).toBe("There is nothing here that you can see.");
    const unknown = Object.fromEntries(Object.keys(input).map((field) => [field, crypto.randomUUID()]));
    const named = ["space", "item", "kit", "note"].filter((field) => field in input);
    const missing = { ...input, ...Object.fromEntries(named.map((field) => [field, unknown[field]])) };
    expect(await refusal(agent, tool, missing), tool).toBe("There is nothing here that you can see.");
    expect(await refusal(agent, tool, { ...input, person: adas })).not.toMatch(/Example|Ada/);
  }
  const bosSpace = await personalCode(bo);
  const stolen = { space: bosSpace, name: "Taken", items: [idOf(item)] };
  expect(await refusal(agent, "add_kit", stolen)).toBe("Choose only items that are in this inventory now, each once.");

  expect(await recordsOf(ada, Object.keys(before))).toEqual(before);
  expect(await use(agent, "list_spaces")).toEqual([{ id: bosSpace, kind: "personal", name: "Bo", role: "owner" }]);
  const { items } = await use(agent, "list_items", { space: bosSpace });
  expect(items.map(({ id }: { id: string }) => id)).toEqual([idOf(bosPot)]);
});

test("only a key that is connected now opens records, and it opens no page", async ({ app, ada, bo, request }) => {
  await addItemDirectly(ada, { name: "Example lamp" });
  const key = await agentKey(ada);
  const agent = await openClient(app, key);
  const session = (await ada.storageState()).cookies[0].value;
  const call = (headers: Record<string, string>) =>
    request.post("/mcp", {
      headers: { accept: "application/json, text/event-stream", ...headers },
      data: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "list_spaces", arguments: {} } },
    });
  expect(await (await call({ authorization: `Bearer ${key}` })).text()).toContain("Ada");

  const adasCode = await personalCode(ada);
  const refusals = [
    await call({}),
    await call({ authorization: "Bearer guess" }),
    await call({ authorization: "Ada" }),
    await call({ authorization: `Bearer ${adasCode}` }),
    await call({ authorization: `Bearer ${session}` }),
    await call({ cookie: `__Host-session=${session}`, "x-user": "Ada" }),
  ];
  expect(refusals.map((refusal) => refusal.status())).toEqual([401, 401, 400, 401, 401, 401]);
  for (const refusal of refusals) expect(await refusal.text()).not.toMatch(/Ada|Example/);
  for (const path of ["/items/new", "/agents"]) {
    for (const [name, value] of [["cookie", `__Host-session=${key}`], ["authorization", `Bearer ${key}`]]) {
      expect((await request.get(path, { headers: { [name]: value } })).status()).toBe(401);
    }
  }

  const agentsPage = await (await ada.get("/agents")).text();
  expect(agentsPage).not.toContain(key);
  const disconnect = agentsPage.match(/\/agents\/[\da-f-]+\/disconnect/)![0];
  expect(await (await bo.post(disconnect)).text()).toContain("No agent is connected");
  await use(agent, "list_spaces");
  alter(app, "d1/miniflare-D1DatabaseObject", `UPDATE agents SET expires_at = unixepoch() WHERE person_id = '${adasCode}'`);
  await expect(use(agent, "list_spaces")).rejects.toThrow();
  expect(await (await ada.get("/agents")).text()).toContain("No agent is connected");
});

test("a call that is still arriving when Ada disconnects its agent reads and changes nothing", async ({ app, ada }) => {
  const lamp = await addItemDirectly(ada, { name: "Example lamp" });
  const key = await agentKey(ada);
  const disconnect = (await (await ada.get("/agents")).text()).match(/\/agents\/[\da-f-]+\/disconnect/)![0];
  const calls = [
    { name: "read_item", arguments: { item: idOf(lamp) } },
    { name: "update_item", arguments: { item: idOf(lamp), version: "", name: "Taken" } },
  ].map((params) => {
    const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params });
    const call = startRequest(`${app.url}/mcp`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${key}`,
        accept: "application/json, text/event-stream",
        "content-type": "application/json",
        "content-length": body.length,
      },
    });
    const answered = once(call, "response") as Promise<[IncomingMessage]>;
    call.write(body.slice(0, 1));
    return { answered, finish: () => call.end(body.slice(1)) };
  });
  // By the time that these are answered, the app has long begun with the calls.
  for (const _ of [1, 2, 3]) expect((await ada.get(lamp)).status()).toBe(200);

  expect((await ada.post(disconnect)).status()).toBe(200);
  for (const { answered, finish } of calls) {
    finish();
    const [answer] = await answered;
    const said = await text(answer);
    expect(said).toContain("This agent is no longer connected.");
    expect(said).not.toContain("Example lamp");
  }
  expect(await (await ada.get(lamp)).text()).toContain("Example lamp");
});

test("sending one connection form twice connects one agent, and Bo cannot use a form that Ada opened", async ({ ada, bo }) => {
  const form = { ...(await openForm(ada, "/agents")), name: "Example laptop" };

  expect((await ada.post("/agents", { form })).status()).toBe(200);
  const again = await ada.post("/agents", { form });
  expect(again.status()).toBe(409);
  expect(await again.text()).toContain("its key is shown only once");
  expect((await ada.post("/agents", { form: { ...form, name: " " } })).status()).toBe(400);
  expect((await (await ada.get("/agents")).text()).match(/<li>/g)).toHaveLength(1);

  expect((await bo.post("/agents", { form: await openForm(ada, "/agents") })).status()).toBe(409);
  expect(await (await bo.get("/agents")).text()).toContain("No agent is connected");
});

test("an agent cannot send a photo that says more than the picture or is larger than phones send", async ({ app, ada }) => {
  const item = idOf(await addItemDirectly(ada, { name: "Example lamp" }, redPhoto));
  const agent = await clientOf(app, ada);
  const picture = bluePhoto.buffer;
  const withSegment = (marker: number, content: string) => {
    const header = Buffer.from([0xff, marker, 0, content.length + 2]);
    return Buffer.concat([picture.subarray(0, 2), header, Buffer.from(content, "latin1"), picture.subarray(2)]);
  };
  const frame = picture.indexOf(Buffer.from([0xff, 0xc0]));
  const wide = Buffer.from(picture);
  wide.writeUInt16BE(1281, frame + 7);

  for (const [photo, problem] of [
    [withSegment(0xe1, "Exif\0\0 Example shed"), "remove everything but the picture"],
    [withSegment(0xfe, "Example shed"), "remove everything but the picture"],
    [withSegment(0xe0, "JFXX\0\x13 a small copy"), "remove everything but the picture"],
    [withSegment(0xe0, "JFIF\0\x01\x02\0\0\x01\0\x01\x01\x01 a small copy"), "remove everything but the picture"],
    [withSegment(0xe2, "MPF\0 Example shed"), "remove everything but the picture"],
    [withSegment(0xee, "Example shed"), "remove everything but the picture"],
    [Buffer.concat([picture, withSegment(0xe1, "Exif\0\0")]), "remove everything but the picture"],
    [wide, "at most 1280 pixels"],
    [Buffer.from("not an image"), "Send a JPEG photo."],
  ] as const) {
    const { version } = await use(agent, "read_item", { item });
    expect(await refusal(agent, "set_photo", { item, version, jpeg: photo.toString("base64") })).toContain(problem);
  }

  expect(await readPhoto(agent, item)).toEqual(redPhoto.buffer);
  // How editors mark the colours of a picture.
  const { version } = await use(agent, "read_item", { item });
  const withColours = withSegment(0xee, "Adobe\0\x64\0\0\0\0\x01");
  await use(agent, "set_photo", { item, version, jpeg: withColours.toString("base64") });
  expect(await readPhoto(agent, item)).toEqual(withColours);
});

test("an older version, an impossible entry or an unknown field changes nothing", async ({ app, ada }) => {
  const item = await addItemDirectly(ada, { name: "Example sling", count: "2" }, redPhoto);
  const kit = await addKitDirectly(ada, "Example kit", [item]);
  const note = await addNoteDirectly(ada, "Example drill");
  const agent = await clientOf(app, ada);
  const space = await personalCode(ada);
  const before = await recordsOf(ada, ["/", "/kits", "/notes", item, kit, note]);

  const stale = recordCalls({ space, item: idOf(item), kit: idOf(kit), note: idOf(note) }, "older");
  for (const [tool, input] of stale.filter(([, input]) => "version" in input)) {
    expect(await refusal(agent, tool, input), tool).toMatch(/^Nothing was .*changed after you read it/);
  }
  const current = { item: idOf(item), version: "" };
  for (const mistake of [{ name: " " }, { name: "x".repeat(201) }, { count: 0 }, { count: 1.5 }, { weightGrams: 0 }, { weight: 5 }, { condition: "lost" }]) {
    await refusal(agent, "update_item", { ...current, ...mistake });
  }
  expect(await refusal(agent, "split_item", { ...current, pieces: 2 })).toContain("no piece would have stayed");
  expect(await refusal(agent, "update_note", { note: idOf(note), version: "", lender: " ", gear: "Changed" })).toContain("Say whom to ask");
  expect(await refusal(agent, "update_kit", { kit: idOf(kit), version: "", name: " ", items: [] })).toContain("Give the kit a name");

  expect(await recordsOf(ada, Object.keys(before))).toEqual(before);
});

test("protocol errors, refusals and failures put nothing private in the answers or the log", async ({ app, ada, bo, request }) => {
  const item = idOf(await addItemDirectly(ada, { name: "Example lamp", location: "Example shed" }, redPhoto));
  const [adasKey, bosKey] = [await agentKey(ada), await agentKey(bo)];
  const [adas, bos] = [await openClient(app, adasKey), await openClient(app, bosKey)];
  const earlier = app.log().length;
  const log = () => app.log().slice(earlier);
  const answers: string[] = [];
  const send = async (key: string, data: string, contentType = "application/json") => {
    const headers = { authorization: `Bearer ${key}`, accept: "application/json, text/event-stream", "content-type": contentType };
    const answer = await request.post("/mcp", { headers, data: Buffer.from(data) });
    expect(answer.status()).toBeGreaterThanOrEqual(400);
    answers.push(await answer.text());
  };

  await send("guess", "Private words");
  await send(bosKey, "{ Private words");
  await send(bosKey, '"Private words"', "text/plain");
  await send(bosKey, '{ "jsonrpc": "Private words" }');
  expect((await request.get("/mcp", { headers: { authorization: `Bearer ${bosKey}` } })).status()).toBe(405);
  answers.push(await refusal(bos, "read_item", { item }));
  answers.push(await refusal(bos, "update_item", { item, version: "", weightGrams: "Private words" }));
  await bos.callTool({ name: "guess", arguments: { item: "Private words" } }).catch((error: Error) => answers.push(error.message));
  alter(app, "d1/miniflare-D1DatabaseObject", "CREATE TRIGGER broken BEFORE UPDATE ON items BEGIN SELECT RAISE(ABORT, 'broken'); END");
  const failed = await refusal(adas, "update_item", { item, version: "", name: "Private words" });
  alter(app, "d1/miniflare-D1DatabaseObject", "DROP TRIGGER broken");
  expect(failed).toBe("Something went wrong. Read the record again before you retry.");
  answers.push(failed);

  await expect.poll(log).toContain("D1_ERROR: broken");
  await request.get("/mcp");
  await expect.poll(log).toContain("GET /mcp 401 Unauthorized");
  expect(answers).toHaveLength(8);
  for (const secret of [adasKey, bosKey, "Private words", "Example lamp", "Example shed", "Ada", await personalCode(ada), "D1_ERROR"]) {
    expect(answers.join("\n")).not.toContain(secret);
    if (secret !== "D1_ERROR") expect(log()).not.toContain(secret);
  }
});
