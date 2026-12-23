import { test, expect } from "./fixtures";
import type { Locator } from "@playwright/test";
import { createOrgViaUi, fillStable, signupAndReachDashboard } from "./helpers";

test.setTimeout(180_000);

const STEP_TIMEOUT = 30000;

test.describe("Recurring schedules", () => {
  test("creates a schedule, then pauses, resumes, and deletes it", async ({ page }) => {
    const timestamp = Date.now();
    const name = `E2E Schedule ${timestamp}`;

    await signupAndReachDashboard(page, "schedules");
    await createOrgViaUi(page, "schedules", timestamp);

    await page.goto("/dashboard/schedules");
    await expect(page.getByRole("heading", { name: "Recurring Schedules" })).toBeVisible({
      timeout: STEP_TIMEOUT,
    });
    await expect(page.getByText("No recurring schedules yet.")).toBeVisible({
      timeout: STEP_TIMEOUT,
    });

    await page.getByRole("button", { name: "Create schedule" }).first().click({
      timeout: STEP_TIMEOUT,
    });

    const modal = page.getByRole("dialog");
    await fillStable(modal.getByLabel("Name", { exact: true }), name);
    await fillStable(modal.getByLabel("From address", { exact: true }), "news@example.com");
    await fillStable(modal.getByLabel("Recipients", { exact: true }), "recipient@example.com");
    await fillStable(modal.getByLabel("Subject", { exact: true }), "Weekly digest");
    await fillStable(modal.getByLabel("HTML body", { exact: true }), "<p>Hello {{name}}</p>");
    await modal.getByRole("button", { name: "Create schedule" }).click({ timeout: STEP_TIMEOUT });

    await expect(page.getByText("Schedule created.")).toBeVisible({ timeout: STEP_TIMEOUT });

    const row = (): Locator => page.locator("tr", { hasText: name });

    await expect(row()).toBeVisible({ timeout: STEP_TIMEOUT });
    await expect(row().getByText("Active", { exact: true })).toBeVisible({ timeout: STEP_TIMEOUT });
    await expect(row().getByText(/^in \d+[mhd]$/)).toBeVisible({ timeout: STEP_TIMEOUT });

    await row().getByRole("button", { name: "Pause" }).click({ timeout: STEP_TIMEOUT });
    await expect(page.getByText("Schedule paused.")).toBeVisible({ timeout: STEP_TIMEOUT });
    await expect(row().getByText("Paused", { exact: true })).toBeVisible({ timeout: STEP_TIMEOUT });
    await expect(row().getByText("—")).toBeVisible({ timeout: STEP_TIMEOUT });

    await row().getByRole("button", { name: "Resume" }).click({ timeout: STEP_TIMEOUT });
    await expect(page.getByText("Schedule resumed.")).toBeVisible({ timeout: STEP_TIMEOUT });
    await expect(row().getByText("Active", { exact: true })).toBeVisible({ timeout: STEP_TIMEOUT });

    await row().getByRole("button", { name: "Delete" }).click({ timeout: STEP_TIMEOUT });
    const confirm = page.getByRole("dialog");
    await expect(confirm.getByText("Delete schedule?")).toBeVisible({ timeout: STEP_TIMEOUT });
    await confirm.getByRole("button", { name: "Delete schedule" }).click({ timeout: STEP_TIMEOUT });

    await expect(page.getByText("Schedule deleted.")).toBeVisible({ timeout: STEP_TIMEOUT });
    await expect(page.getByText("No recurring schedules yet.")).toBeVisible({
      timeout: STEP_TIMEOUT,
    });
    await expect(page.getByText(name)).toHaveCount(0);
  });
});
