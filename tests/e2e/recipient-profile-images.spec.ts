import { test, expect } from "./fixtures";
import type { Page } from "@playwright/test";
import { createOrgViaUi, eventually, fillStable, signupAndReachDashboard } from "./helpers";
import { pngBytes } from "../helpers/images";

test.setTimeout(120_000);

const STEP_TIMEOUT = 15000;

async function createProfileViaUi(page: Page, name: string): Promise<void> {
  await eventually(async () => {
    if (await page.getByText(name).isVisible()) {
      return;
    }
    await page.getByRole("button", { name: "Create profile" }).first().click({
      timeout: STEP_TIMEOUT,
    });
    const modal = page.locator("div.fixed.inset-0.z-50");
    await fillStable(modal.getByPlaceholder("Acme Corp CSR team"), name);
    await modal.getByRole("button", { name: "Create profile" }).click({ timeout: STEP_TIMEOUT });
    await expect(page.getByText(name)).toBeVisible({ timeout: STEP_TIMEOUT });
  });
}

test.describe("Recipient profile images", () => {
  test("uploads, lists, and removes an image on a recipient profile", async ({ page }) => {
    const timestamp = Date.now();
    const profileName = `E2E Image profile ${timestamp}`;
    const fileName = "logo.png";

    await signupAndReachDashboard(page, "profile-images");
    await createOrgViaUi(page, "profile-images", timestamp);

    await page.goto("/dashboard/recipient-profiles");
    await expect(page.getByRole("heading", { name: "Recipient Profiles" })).toBeVisible({
      timeout: STEP_TIMEOUT,
    });
    await createProfileViaUi(page, profileName);

    const row = page.locator("tr", { hasText: profileName });
    await row.getByRole("button", { name: "Images" }).click({ timeout: STEP_TIMEOUT });

    const modal = page.locator("div.fixed.inset-0.z-50");
    await expect(modal.getByText("No images attached to this profile yet.")).toBeVisible({
      timeout: STEP_TIMEOUT,
    });

    await modal.getByLabel("Image file").setInputFiles({
      name: fileName,
      mimeType: "image/png",
      buffer: Buffer.from(pngBytes(1200, 800)),
    });
    await modal.getByRole("checkbox", { name: "OpenAI" }).check({ timeout: STEP_TIMEOUT });
    await modal.getByRole("button", { name: "Upload image" }).click({ timeout: STEP_TIMEOUT });

    await expect(modal.getByText(fileName)).toBeVisible({ timeout: STEP_TIMEOUT });
    await expect(modal.getByText("PNG · 24 B · 1200×800px")).toBeVisible({ timeout: STEP_TIMEOUT });
    const listItem = modal.locator("li", { hasText: fileName });
    await expect(listItem.getByText("OpenAI")).toBeVisible({ timeout: STEP_TIMEOUT });

    await modal.getByRole("button", { name: "Remove" }).click({ timeout: STEP_TIMEOUT });
    const confirmDialog = page.locator("div.fixed.inset-0.z-50").last();
    await confirmDialog
      .getByRole("button", { name: "Remove image" })
      .click({ timeout: STEP_TIMEOUT });

    await expect(modal.getByText("No images attached to this profile yet.")).toBeVisible({
      timeout: STEP_TIMEOUT,
    });
    await expect(modal.getByText(fileName)).toHaveCount(0);
  });

  test("rejects a file that is not a supported image", async ({ page }) => {
    const timestamp = Date.now();
    const profileName = `E2E Image reject ${timestamp}`;

    await signupAndReachDashboard(page, "profile-images-reject");
    await createOrgViaUi(page, "profile-images-reject", timestamp);

    await page.goto("/dashboard/recipient-profiles");
    await createProfileViaUi(page, profileName);

    const row = page.locator("tr", { hasText: profileName });
    await row.getByRole("button", { name: "Images" }).click({ timeout: STEP_TIMEOUT });

    const modal = page.locator("div.fixed.inset-0.z-50");
    await modal.getByLabel("Image file").setInputFiles({
      name: "notes.txt",
      mimeType: "text/plain",
      buffer: Buffer.from("not an image"),
    });
    await modal.getByRole("checkbox", { name: "OpenAI" }).check({ timeout: STEP_TIMEOUT });
    await modal.getByRole("button", { name: "Upload image" }).click({ timeout: STEP_TIMEOUT });

    await expect(modal.getByText("Only PNG, JPEG, and WebP images can be attached")).toBeVisible({
      timeout: STEP_TIMEOUT,
    });
    await expect(modal.getByText("No images attached to this profile yet.")).toBeVisible({
      timeout: STEP_TIMEOUT,
    });
  });

  test("offers the profile images in the Compose AI panel", async ({ page }) => {
    const timestamp = Date.now();
    const profileName = `E2E Image compose ${timestamp}`;
    const fileName = "brand.png";

    await signupAndReachDashboard(page, "profile-images-compose");
    await createOrgViaUi(page, "profile-images-compose", timestamp);

    await page.goto("/dashboard/recipient-profiles");
    await createProfileViaUi(page, profileName);

    const row = page.locator("tr", { hasText: profileName });
    await row.getByRole("button", { name: "Images" }).click({ timeout: STEP_TIMEOUT });

    const modal = page.locator("div.fixed.inset-0.z-50");
    await modal.getByLabel("Image file").setInputFiles({
      name: fileName,
      mimeType: "image/png",
      buffer: Buffer.from(pngBytes(1200, 800)),
    });
    await modal.getByRole("checkbox", { name: "OpenAI" }).check({ timeout: STEP_TIMEOUT });
    await modal.getByRole("button", { name: "Upload image" }).click({ timeout: STEP_TIMEOUT });
    await expect(modal.getByText(fileName)).toBeVisible({ timeout: STEP_TIMEOUT });

    await page.goto("/dashboard/settings");
    await page.locator("input[name='ai-mode']").nth(1).click({ timeout: STEP_TIMEOUT });
    await expect(page.getByText("AI settings updated.").last()).toBeVisible({
      timeout: STEP_TIMEOUT,
    });

    await page.goto("/dashboard/email-messages/compose");
    const panel = page.getByTestId("ai-draft-panel");
    const loadImages = panel.getByRole("button", { name: "Add images (optional)" });
    await expect(loadImages).toBeVisible({ timeout: STEP_TIMEOUT });
    await loadImages.click({ timeout: STEP_TIMEOUT });

    await expect(panel.getByText(fileName)).toBeVisible({ timeout: STEP_TIMEOUT });
    await expect(panel.getByText("Shared with: OpenAI")).toBeVisible({ timeout: STEP_TIMEOUT });
  });
});
