import type { Locator } from "@playwright/test";
import {
  addItem,
  addItemDirectly,
  bluePhoto,
  choosePhoto,
  expect,
  fact,
  itemEntry,
  openAddForm,
  openForm,
  progressivePhoto,
  redPhoto,
  signIn,
  test,
} from "./support/test.ts";

/** It starts and ends as a JPEG image, with nothing usable in between. */
const damagedPhoto = {
  ...redPhoto,
  buffer: Buffer.concat([redPhoto.buffer.subarray(0, 20), Buffer.alloc(500), redPhoto.buffer.subarray(-2)]),
};

/** Checks which of the generated pictures the browser actually shows. */
async function expectColour(photo: Locator, colour: "red" | "blue") {
  await expect
    .poll(() =>
      photo.evaluate((image: HTMLImageElement) => {
        const context = new OffscreenCanvas(1, 1).getContext("2d")!;
        context.drawImage(image, 0, 0, 1, 1);
        const [red, , blue] = context.getImageData(0, 0, 1, 1).data;
        return red > 200 && blue < 50 ? "red" : blue > 200 && red < 50 ? "blue" : "neither";
      }),
    )
    .toBe(colour);
}

test("Ada tells similar lamps apart by photo, then updates one and reopens it", async ({ page }) => {
  await signIn(page, "Ada");
  await addItem(page, "Example lamp", { photo: redPhoto });
  const red = page.locator(`a[href="${new URL(page.url()).pathname}"]`);
  await addItem(page, "Example lamp", { photo: bluePhoto });
  const blue = page.locator(`a[href="${new URL(page.url()).pathname}"]`);
  await page.getByRole("link", { name: "Inventory" }).click();
  await expectColour(red.locator("img"), "red");
  await expectColour(blue.locator("img"), "blue");

  await blue.click();
  const photo = page.getByRole("img", { name: "Photo of Example lamp" });
  await expectColour(photo, "blue");
  await choosePhoto(page, redPhoto);
  await page.getByRole("button", { name: "Save changes" }).click();
  await expectColour(photo, "red");

  await page.getByRole("link", { name: "Inventory" }).click();
  await expectColour(blue.locator("img"), "red");
  await blue.click();
  await expectColour(photo, "red");
  await expect(fact(page, "Weight")).toHaveText("Unknown weight");
});

test("Ada finds the items without a photo, edits one and adds its photo later", async ({ page }) => {
  await signIn(page, "Ada");
  await addItem(page, "Example lamp", { weight: "100", photo: redPhoto });
  await addItem(page, "Example pot");
  await addItem(page, "Example rope");
  const items = page.getByRole("listitem");
  const openMissing = async (count: number) => {
    await page.getByRole("link", { name: "Inventory" }).click();
    await page.getByRole("link", { name: `Without a photo (${count})` }).click();
    await expect(page.getByRole("heading", { name: "Items without a photo" })).toBeVisible();
  };

  await openMissing(2);
  await expect(items).toHaveText([/Example pot/, /Example rope/]);
  await page.getByRole("link", { name: "Example pot" }).click();
  await page.getByLabel("Weight in grams").fill("300");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(fact(page, "Weight")).toHaveText("300 g");
  await openMissing(2);
  await page.getByRole("link", { name: "Example pot" }).click();
  await choosePhoto(page, bluePhoto);
  await page.getByRole("button", { name: "Save changes" }).click();
  await expectColour(page.getByRole("img", { name: "Photo of Example pot" }), "blue");

  await openMissing(1);
  await expect(items).toHaveText([/Example rope/]);
  await page.getByRole("link", { name: "Inventory" }).click();
  await expect(items).toHaveText([/Example lamp.*100 g/, /Example pot.*300 g/, /Example rope.*Unknown weight/]);
  await expectColour(items.nth(0).locator("img"), "red");
  await expectColour(items.nth(1).locator("img"), "blue");
});

test("a camera photo is saved small, upright and without where it was taken", async ({ page }) => {
  await signIn(page, "Ada");
  const pixels = await page.evaluate(async () => {
    const canvas = new OffscreenCanvas(4000, 3000);
    const context = canvas.getContext("2d")!;
    context.fillStyle = "red";
    context.fillRect(0, 0, 4000, 3000);
    const image = await canvas.convertToBlob({ type: "image/jpeg" });
    return [...new Uint8Array(await image.arrayBuffer())];
  });
  // Exif data that says the camera was turned a quarter, followed by a place.
  const exif = Buffer.concat([
    Buffer.from("457869660000" + "4d4d002a00000008" + "0001" + "0112000300000001" + "00060000" + "00000000", "hex"),
    Buffer.from("Example cave entrance"),
  ]);
  const segment = Buffer.concat([Buffer.from([0xff, 0xe1, 0, exif.length + 2]), exif]);
  const [start, rest] = [Buffer.from(pixels.slice(0, 2)), Buffer.from(pixels.slice(2))];

  await addItem(page, "Example lamp", { photo: { ...redPhoto, buffer: Buffer.concat([start, segment, rest]) } });

  const photo = page.getByRole("img", { name: "Photo of Example lamp" });
  await expectColour(photo, "red");
  expect(await photo.evaluate((image: HTMLImageElement) => [image.naturalWidth, image.naturalHeight])).toEqual([960, 1280]);
  const saved = await (await page.request.get(`${page.url()}/photo`)).body();
  expect(saved.includes("Example cave entrance")).toBe(false);
});

test("no photo can be chosen while the script that shrinks it is missing, and the item can still be added", async ({ page }) => {
  await signIn(page, "Ada");
  await page.route("**/photo.js", (route) => route.abort());
  await page.goto("/items/new");

  await expect(page.getByLabel("Photo")).toBeDisabled();
  await page.getByLabel("Name").fill("Example lamp");
  await page.getByRole("button", { name: "Add item" }).click();

  await expect(page.getByRole("heading", { name: "Example lamp" })).toBeVisible();
});

test("a file the browser cannot open as a picture is refused and the current photo stays", async ({ page }) => {
  await signIn(page, "Ada");
  await addItem(page, "Example lamp", { photo: redPhoto });

  await choosePhoto(page, damagedPhoto);

  await expect(page.getByRole("alert")).toHaveText("This file is not a picture your browser can open. Choose another one.");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("alert")).toBeHidden();
  await expectColour(page.getByRole("img", { name: "Photo of Example lamp" }), "red");
  await choosePhoto(page, bluePhoto);
  await page.getByRole("button", { name: "Save changes" }).click();
  await expectColour(page.getByRole("img", { name: "Photo of Example lamp" }), "blue");
});

test("a name of only spaces is refused before the chosen photo is lost", async ({ page }) => {
  await signIn(page, "Ada");
  await page.goto("/items/new");
  await page.getByLabel("Name").fill("  ");
  await choosePhoto(page, redPhoto);
  await page.getByRole("button", { name: "Add item" }).click();
  await page.getByLabel("Name").fill("Example lamp");
  await page.getByRole("button", { name: "Add item" }).click();

  await expectColour(page.getByRole("img", { name: "Photo of Example lamp" }), "red");
});

test("Bo and a signed-out visitor can neither open nor replace the photo of Ada's lamp", async ({ ada, bo, request, app }) => {
  const lamp = await addItemDirectly(ada, { name: "Example lamp" }, redPhoto);
  const multipart = { ...(await openForm(ada, lamp)), ...itemEntry({ name: "Taken", weight: "1" }), photo: bluePhoto };
  const headers = { origin: app.url, cookie: "__Host-session=guess" };

  for (const [refusal, status] of [
    [await bo.get(`${lamp}/photo`), 404],
    [await bo.post(lamp, { multipart }), 404],
    [await request.get(`${lamp}/photo`, { headers }), 401],
    [await request.post(lamp, { headers, multipart }), 401],
  ] as const) {
    expect(refusal.status()).toBe(status);
    expect(refusal.headers()["content-type"]).toContain("text/html");
    expect(await refusal.text()).not.toMatch(/Ada|Example lamp/);
  }

  const photo = await ada.get(`${lamp}/photo`);
  expect(photo.headers()).toMatchObject({ "content-type": "image/jpeg", "cache-control": "no-store" });
  expect(await photo.body()).toEqual(redPhoto.buffer);
  expect(await (await ada.get(lamp)).text()).toMatch(/Example lamp.*Ada.*Unknown weight/s);
});

/** The blue photo with other bytes at one place, which its browser then refuses to open. */
function altered(position: number, hex: string) {
  const buffer = Buffer.from(bluePhoto.buffer);
  buffer.write(hex, position, "hex");
  return { ...bluePhoto, buffer };
}

test("a file that is not a usable JPEG image changes no photo and adds no item", async ({ ada }) => {
  const lamp = await addItemDirectly(ada, { name: "Example lamp" }, redPhoto);
  const png = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");
  const invalid = [
    { ...bluePhoto, buffer: Buffer.from("not an image") },
    { ...bluePhoto, buffer: png },
    { ...bluePhoto, buffer: bluePhoto.buffer.subarray(0, 400) },
    { ...bluePhoto, buffer: Buffer.alloc(0) },
    { ...bluePhoto, buffer: Buffer.concat([bluePhoto.buffer.subarray(0, 400), Buffer.alloc(10_000_000), bluePhoto.buffer.subarray(400)]) },
    damagedPhoto,
    altered(0x1ee, "fffe"), // no quantization tables
    altered(0x27d, "0000"), // no height
    altered(0x290, "ff"), // impossible Huffman codes
    altered(0x2ec, "33"), // pixels that use a missing Huffman table
    altered(0x283, "44"), // more pixels at once than the format allows
    altered(0x2ed, "01"), // one colour twice and another never
    "not a file",
  ];

  for (const photo of invalid) {
    const entry = { ...itemEntry({ name: "Changed", weight: "1" }), photo };
    for (const [path, multipart] of [[lamp, entry], ["/items", { ...(await openAddForm(ada)), ...entry }]] as const) {
      const refusal = await ada.post(path, { multipart });
      expect(refusal.status()).toBe(400);
      expect(await refusal.text()).toContain("Choose a JPEG photo of up to 10 MB.");
    }
  }

  expect(await (await ada.get(`${lamp}/photo`)).body()).toEqual(redPhoto.buffer);
  const inventory = await (await ada.get("/")).text();
  expect(inventory).toContain("0 g known, 1 weight missing");
  expect(inventory).not.toContain("Changed");
});

test("a progressive JPEG image sent directly becomes the photo", async ({ ada }) => {
  const lamp = await addItemDirectly(ada, { name: "Example lamp" }, redPhoto);

  await ada.post(lamp, { multipart: { ...(await openForm(ada, lamp)), ...itemEntry(), photo: progressivePhoto } });

  expect(await (await ada.get(`${lamp}/photo`)).body()).toEqual(progressivePhoto.buffer);
});
