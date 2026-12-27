import { test, expect } from "./fixtures";
import type { Page } from "@playwright/test";
import { createOrgViaUi, eventually, fillStable, signupAndReachDashboard } from "./helpers";

test.setTimeout(120_000);

const STEP_TIMEOUT = 15000;

async function createProfileViaUi(page: Page, name: string, tone: string): Promise<void> {
  await eventually(async () => {
    if (await page.getByText(name).isVisible()) {
      return;
    }
    await page.getByRole("button", { name: "Create profile" }).first().click({
      timeout: STEP_TIMEOUT,
    });
    const modal = page.locator("div.fixed.inset-0.z-50");
    await fillStable(modal.getByPlaceholder("Acme Corp CSR team"), name);
    await fillStable(modal.getByPlaceholder("e.g. warm but formal"), tone);
    await modal.getByRole("button", { name: "Create profile" }).click({ timeout: STEP_TIMEOUT });
    await expect(page.getByText(name)).toBeVisible({ timeout: STEP_TIMEOUT });
  });
}

test.describe("Recipient profiles", () => {
  test("creates, edits, and deletes a recipient profile", async ({ page }) => {
    const timestamp = Date.now();
    const profileName = `E2E Profile ${timestamp}`;
    const editedName = `E2E Profile edited ${timestamp}`;

    await signupAndReachDashboard(page, "profiles");
    await createOrgViaUi(page, "profiles", timestamp);

    await page.goto("/dashboard/recipient-profiles");
    await expect(page.getByRole("heading", { name: "Recipient Profiles" })).toBeVisible({
      timeout: STEP_TIMEOUT,
    });
    await expect(page.getByText("No recipient profiles yet.")).toBeVisible({
      timeout: STEP_TIMEOUT,
    });

    await createProfileViaUi(page, profileName, "warm but formal");
    await expect(page.getByText(profileName)).toBeVisible({ timeout: STEP_TIMEOUT });

    const row = page.locator("tr", { hasText: profileName });
    await row.getByRole("button", { name: "Edit" }).click({ timeout: STEP_TIMEOUT });
    const modal = page.locator("div.fixed.inset-0.z-50");
    await fillStable(modal.getByPlaceholder("Acme Corp CSR team"), editedName);
    await modal.getByRole("button", { name: "Update profile" }).click({ timeout: STEP_TIMEOUT });
    await expect(page.getByText(editedName)).toBeVisible({ timeout: STEP_TIMEOUT });

    const editedRow = page.locator("tr", { hasText: editedName });
    await editedRow.getByRole("button", { name: "Delete" }).click({ timeout: STEP_TIMEOUT });
    const deleteDialog = page.locator("div.fixed.inset-0.z-50");
    await deleteDialog.getByRole("button", { name: "Delete profile" }).click({
      timeout: STEP_TIMEOUT,
    });
    await expect(page.getByText("No recipient profiles yet.")).toBeVisible({
      timeout: STEP_TIMEOUT,
    });
    await expect(page.getByText(profileName)).toHaveCount(0);
  });

  test("does not expose another organization's profiles", async ({ page, browser }) => {
    const timestamp = Date.now();
    const profileName = `E2E OrgA profile ${timestamp}`;

    await signupAndReachDashboard(page, "profiles-a");
    await createOrgViaUi(page, "profiles-a", timestamp);
    await page.goto("/dashboard/recipient-profiles");
    await createProfileViaUi(page, profileName, "formal");

    const secondContext = await browser.newContext();
    const secondPage = await secondContext.newPage();
    try {
      await signupAndReachDashboard(secondPage, "profiles-b");
      await createOrgViaUi(secondPage, "profiles-b", timestamp);
      await secondPage.goto("/dashboard/recipient-profiles");
      await expect(secondPage.getByText("No recipient profiles yet.")).toBeVisible({
        timeout: STEP_TIMEOUT,
      });
      await expect(secondPage.getByText(profileName)).toHaveCount(0);
    } finally {
      await secondContext.close();
    }
  });
});
