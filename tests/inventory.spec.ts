import type { Page } from "@playwright/test";
import { expect, signIn, test } from "./support/test.ts";

async function addItem(page: Page, name: string, weight = "") {
  await page.goto("/");
  await page.getByRole("link", { name: "Add an item" }).click();
  await page.getByLabel("Name").fill(name);
  await page.getByLabel("Weight in grams").fill(weight);
  await page.getByRole("button", { name: "Add item" }).click();
  await expect(page.getByRole("heading", { name })).toBeVisible();
}

test("the total shows the known weight and how many weights are missing", async ({ page }) => {
  await signIn(page, "Ada");
  await addItem(page, "Example pot", "100");
  await addItem(page, "Example lamp");
  await expect(page.getByText("Unknown weight")).toBeVisible();

  await page.getByRole("link", { name: "Inventory" }).click();

  await expect(page.getByText("100 g known, 1 weight missing")).toBeVisible();
  await expect(page.getByRole("listitem")).toHaveText(["Example lampUnknown weight", "Example pot100 g"]);
});

test("Ada edits her lamp and finds it in the same inventory after signing in again", async ({ page }) => {
  await signIn(page, "Ada");
  await addItem(page, "Example lamp");
  const lamp = page.url();

  await page.getByLabel("Name").fill("Example headlamp");
  await page.getByLabel("Weight in grams").fill("85");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("heading", { name: "Example headlamp" })).toBeVisible();
  await page.getByRole("link", { name: "Inventory" }).click();
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByRole("link", { name: "Sign in with Google" })).toBeVisible();
  await signIn(page, "Ada");
  await page.getByRole("link", { name: "Example headlamp" }).click();

  expect(page.url()).toBe(lamp);
  await expect(page.getByRole("definition")).toHaveText(["Ada", "85 g"]);
});
