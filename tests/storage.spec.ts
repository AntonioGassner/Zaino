import { readdirSync } from "node:fs";
import { join } from "node:path";
import { alter, type App } from "./support/app.ts";
import { addItemDirectly, bluePhoto, expect, itemEntry, openAddForm, openForm, redPhoto, test } from "./support/test.ts";

const entry = (photo: typeof redPhoto) => ({ ...itemEntry(), photo });

function storedPhotos(app: App) {
  return readdirSync(join(app.state, "v3/r2/zaino-photos/blobs")).length;
}

test("a photo that was replaced or came with a repeated add form is not kept", async ({ ada, app }) => {
  const lamp = await addItemDirectly(ada, { name: "Example lamp" }, redPhoto);
  const stored = storedPhotos(app);

  await ada.post(lamp, { multipart: { ...(await openForm(ada, lamp)), ...entry(bluePhoto) } });
  await expect.poll(() => storedPhotos(app)).toBe(stored);

  const form = await openAddForm(ada);
  const multipart = { ...form, ...entry(redPhoto) };
  for (const _ of [1, 2]) expect((await ada.post("/items", { multipart })).status()).toBe(200);
  await expect.poll(() => storedPhotos(app)).toBe(stored + 1);
  expect(await (await ada.get(`/items/${form.id}/photo`)).body()).toEqual(redPhoto.buffer);
});

test("a failure of the photo storage is logged with its cause and nothing private", async ({ ada, app }) => {
  const lamp = await addItemDirectly(ada, { name: "Example lamp" }, redPhoto);
  const earlier = app.log().length;
  const log = () => app.log().slice(earlier);

  alter(app, "r2/miniflare-R2BucketObject", "CREATE TRIGGER full BEFORE INSERT ON _mf_objects BEGIN SELECT RAISE(ABORT, 'full'); END");
  expect((await ada.post(lamp, { multipart: { ...(await openForm(ada, lamp)), ...entry(bluePhoto) } })).status()).toBe(500);
  alter(app, "r2/miniflare-R2BucketObject", "DROP TRIGGER full");
  await expect.poll(log).toContain("put: Unspecified error (0)");
  expect(await (await ada.get(`${lamp}/photo`)).body()).toEqual(redPhoto.buffer);

  alter(app, "r2/miniflare-R2BucketObject", "DELETE FROM _mf_objects");
  expect((await ada.get(`${lamp}/photo`)).status()).toBe(500);
  await expect.poll(log).toContain("The item's photo is missing from storage");
  expect(log()).not.toMatch(/Example lamp|lamp\.jpg|Ada/);
});

test("when an item cannot be saved, its new photo is not kept and the current one stays", async ({ ada, app }) => {
  const lamp = await addItemDirectly(ada, { name: "Example lamp" }, redPhoto);
  const stored = storedPhotos(app);
  const added = { ...(await openAddForm(ada)), ...entry(bluePhoto) };
  const edited = { ...(await openForm(ada, lamp)), ...entry(bluePhoto) };

  for (const [action, path, multipart] of [["UPDATE", lamp, edited], ["INSERT", "/items", added]] as const) {
    alter(app, "d1/miniflare-D1DatabaseObject", `CREATE TRIGGER broken BEFORE ${action} ON items BEGIN SELECT RAISE(ABORT, 'broken'); END`);
    expect((await ada.post(path, { multipart })).status()).toBe(500);
    alter(app, "d1/miniflare-D1DatabaseObject", "DROP TRIGGER broken");
    await expect.poll(() => storedPhotos(app)).toBe(stored);
  }

  expect(await (await ada.get(`${lamp}/photo`)).body()).toEqual(redPhoto.buffer);
});

test("a saved change is not reported as a failure when the old photo cannot be removed", async ({ ada, app }) => {
  const lamp = await addItemDirectly(ada, { name: "Example lamp" }, redPhoto);
  const earlier = app.log().length;
  alter(app, "r2/miniflare-R2BucketObject", "CREATE TRIGGER stuck BEFORE DELETE ON _mf_objects BEGIN SELECT RAISE(ABORT, 'stuck'); END");

  const saved = await ada.post(lamp, { multipart: { ...(await openForm(ada, lamp)), ...entry(bluePhoto), weight: "100" } });

  alter(app, "r2/miniflare-R2BucketObject", "DROP TRIGGER stuck");
  expect(saved.status()).toBe(200);
  expect(await saved.text()).toContain("100 g");
  expect(await (await ada.get(`${lamp}/photo`)).body()).toEqual(bluePhoto.buffer);
  await expect.poll(() => app.log().slice(earlier)).toContain("A photo that no item uses is still stored: delete: ");
});
