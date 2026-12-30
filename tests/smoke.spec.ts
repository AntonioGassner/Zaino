import { expect, signIn, test } from "./support/test.ts";

test("Ada signs in through the identity provider and opens her own inventory", async ({ page }) => {
  await signIn(page, "Ada");

  await expect(page.getByRole("heading", { name: "Ada's inventory" })).toBeVisible();
  await expect(page.getByText("No items yet")).toBeVisible();
});
