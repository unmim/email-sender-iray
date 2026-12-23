import { test, expect } from "./fixtures";
import {
  addDomainViaUi,
  addProviderViaUi,
  createOrgViaUi,
  eventually,
  fillStable,
  signupAndReachDashboard,
} from "./helpers";

test.setTimeout(300_000);

const STEP_TIMEOUT = 30000;

function localDateTimeInputValue(offsetMs: number): string {
  const date = new Date(Date.now() + offsetMs);
  const pad = (value: number): string => String(value).padStart(2, "0");
  return [
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`,
    `${pad(date.getHours())}:${pad(date.getMinutes())}`,
  ].join("T");
}

test.describe("Scheduled email", () => {
  test("schedules a send, then cancels it before the due time", async ({ page }) => {
    const timestamp = Date.now();
    const domain = `e2e-schedule-${timestamp}.example.com`;
    const subject = `E2E scheduled ${timestamp}`;
    const scheduledFor = localDateTimeInputValue(2 * 60 * 60 * 1000);

    await signupAndReachDashboard(page, "schedule");
    await createOrgViaUi(page, "schedule", timestamp);
    await addDomainViaUi(page, domain);
    await addProviderViaUi(page);

    await page.goto("/dashboard/email-messages/compose");
    await expect(page.getByRole("heading", { name: "Compose Email" })).toBeVisible({
      timeout: STEP_TIMEOUT,
    });

    await eventually(async () => {
      await fillStable(page.getByPlaceholder("newsletter"), "sender");
      await page
        .getByRole("combobox", { name: "Sending domain" })
        .selectOption(domain, { timeout: STEP_TIMEOUT });
      await fillStable(page.locator("textarea").nth(0), `recipient@${domain}`);
      await fillStable(page.getByPlaceholder("Your subject line"), subject);
      await fillStable(page.locator("textarea").nth(1), "<p>Scheduled body</p>");
      await fillStable(page.locator("#compose-schedule"), scheduledFor);

      await page.getByRole("button", { name: "Schedule Email" }).click({ timeout: STEP_TIMEOUT });
      await expect(page.getByText("Scheduled send")).toBeVisible({ timeout: 60000 });
    });

    await page.goto("/dashboard/email-messages");
    await expect(page.getByText(subject)).toBeVisible({ timeout: STEP_TIMEOUT });
    await expect(page.getByText("Scheduled", { exact: true }).first()).toBeVisible({
      timeout: STEP_TIMEOUT,
    });

    const expectedInstant = new Date(scheduledFor).toISOString();
    await expect(page.getByRole("columnheader", { name: /scheduled for/i })).toBeVisible({
      timeout: STEP_TIMEOUT,
    });
    const scheduledCell = page.locator(`time[datetime="${expectedInstant}"]`);
    await expect(scheduledCell).toBeVisible({ timeout: STEP_TIMEOUT });
    await expect(
      page.locator("tr", { has: page.locator(`time[datetime="${expectedInstant}"]`) }),
    ).toContainText(/in \d+[mhd]/, { timeout: STEP_TIMEOUT });

    await page.getByRole("button", { name: "View message details" }).first().click({
      timeout: STEP_TIMEOUT,
    });
    const details = page.getByRole("dialog");
    await expect(details).toBeVisible({ timeout: STEP_TIMEOUT });
    await expect(details.getByText("Scheduled for", { exact: true })).toBeVisible({
      timeout: STEP_TIMEOUT,
    });
    await expect(details.locator(`time[datetime="${expectedInstant}"]`)).toBeVisible({
      timeout: STEP_TIMEOUT,
    });
    await page.getByRole("button", { name: "Close dialog" }).click({ timeout: STEP_TIMEOUT });
    await expect(details).toHaveCount(0, { timeout: STEP_TIMEOUT });

    await page.getByRole("button", { name: "Cancel scheduled email" }).first().click({
      timeout: STEP_TIMEOUT,
    });

    await expect(page.getByText("Scheduled email cancelled.")).toBeVisible({
      timeout: STEP_TIMEOUT,
    });
    await expect(page.getByText("Cancelled", { exact: true }).first()).toBeVisible({
      timeout: STEP_TIMEOUT,
    });
    await expect(page.getByRole("button", { name: "Cancel scheduled email" })).toHaveCount(0, {
      timeout: STEP_TIMEOUT,
    });
  });
});
