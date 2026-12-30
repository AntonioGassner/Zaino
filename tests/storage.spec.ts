import { readdirSync } from "node:fs";
import { join } from "node:path";
import type { App } from "./support/app.ts";
import { addItemDirectly, bluePhoto, expect, openAddForm, redPhoto, test } from "./support/test.ts";

const entry = (photo: typeof redPhoto) => ({ name: "Example lamp", weight: "", photo });

function storedPhotos(app: App) {
  return readdirSync(join(app.state, "v3/r2/zaino-photos/blobs")).length;
}

test("a photo that was replaced or came with a repeated add form is not kept", async ({ ada, app }) => {
  const lamp = await addItemDirectly(ada, "Example lamp", "", redPhoto);
  const stored = storedPhotos(app);

  await ada.post(lamp, { multipart: entry(bluePhoto) });
  await expect.poll(() => storedPhotos(app)).toBe(stored);

  const form = await openAddForm(ada);
  const multipart = { ...form, ...entry(redPhoto) };
  for (const _ of [1, 2]) expect((await ada.post("/items", { multipart })).status()).toBe(200);
  await expect.poll(() => storedPhotos(app)).toBe(stored + 1);
  expect(await (await ada.get(`/items/${form.id}/photo`)).body()).toEqual(redPhoto.buffer);
});
