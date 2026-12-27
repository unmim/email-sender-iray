import { test, expect } from "./fixtures";
import type { Page } from "@playwright/test";
import { createOrgViaUi, eventually, fillStable, signupAndReachDashboard } from "./helpers";

test.setTimeout(180_000);

const STEP_TIMEOUT = 15000;

async function createProfileViaUi(page: Page, name: string): Promise<void> {
  await page.goto("/dashboard/recipient-profiles");
  await eventually(async () => {
    if (await page.getByText(name).isVisible()) {
      return;
    }
    await page.getByRole("button", { name: "Create profile" }).first().click({
      timeout: STEP_TIMEOUT,
    });
    const modal = page.locator("div.fixed.inset-0.z-50");
    await fillStable(modal.getByPlaceholder("Acme Corp CSR team"), name);
    await fillStable(modal.getByPlaceholder("e.g. warm but formal"), "warm and concise");
    await modal.getByRole("button", { name: "Create profile" }).click({ timeout: STEP_TIMEOUT });
    await expect(page.getByText(name)).toBeVisible({ timeout: STEP_TIMEOUT });
  });
}

async function openCompose(page: Page): Promise<void> {
  await page.goto("/dashboard/email-messages/compose");
  await expect(page.getByRole("heading", { name: "Compose Email" })).toBeVisible({
    timeout: STEP_TIMEOUT,
  });
}

async function enableAiMode(page: Page, modeIndex: number): Promise<void> {
  await page.goto("/dashboard/settings");
  await expect(page.getByRole("heading", { name: "AI assistant" })).toBeVisible({
    timeout: STEP_TIMEOUT,
  });
  await expect(page.getByText("Included in your plan")).toBeVisible({ timeout: STEP_TIMEOUT });
  await page.locator("input[name='ai-mode']").nth(modeIndex).click({ timeout: STEP_TIMEOUT });
  await expect(page.getByText("AI settings updated.")).toBeVisible({ timeout: STEP_TIMEOUT });
}

function aiDraftPanel(page: Page) {
  return page.getByTestId("ai-draft-panel");
}

test.describe("AI compose panel", () => {
  test("shows the disabled notice when the organization has not enabled AI", async ({ page }) => {
    const timestamp = Date.now();
    await signupAndReachDashboard(page, "ai-off");
    await createOrgViaUi(page, "ai-off", timestamp);

    await openCompose(page);
    await expect(page.getByText("AI assistance not enabled")).toBeVisible({
      timeout: STEP_TIMEOUT,
    });
    await expect(aiDraftPanel(page).getByRole("button", { name: "Generate draft" })).toHaveCount(0);
  });

  test("requires confirmation in ask mode and cancelling leaves the composer untouched", async ({
    page,
  }) => {
    const timestamp = Date.now();
    const profileName = `E2E ask profile ${timestamp}`;
    await signupAndReachDashboard(page, "ai-ask");
    await createOrgViaUi(page, "ai-ask", timestamp);
    await createProfileViaUi(page, profileName);

    await enableAiMode(page, 1);
    await openCompose(page);
    await fillStable(page.getByPlaceholder("Your subject line"), `Composed subject ${timestamp}`);
    const htmlBody = page.getByPlaceholder("<p>Hello {{company}},</p><p>Your message here.</p>");
    await fillStable(htmlBody, `Composed body ${timestamp}`);

    const postsDuringDialog: string[] = [];
    const capture = (request: { method: () => string; url: () => string }) => {
      if (request.method() === "POST") postsDuringDialog.push(request.url());
    };
    page.on("request", capture);

    await aiDraftPanel(page).getByRole("button", { name: "Generate draft" }).click({
      timeout: STEP_TIMEOUT,
    });
    const confirmDialog = page.locator("div.fixed.inset-0.z-50");
    await expect(confirmDialog.getByText("Use the AI assistant?")).toBeVisible({
      timeout: STEP_TIMEOUT,
    });

    await confirmDialog.getByRole("button", { name: "Cancel", exact: true }).click({
      timeout: STEP_TIMEOUT,
    });
    await expect(confirmDialog).toHaveCount(0);
    page.off("request", capture);

    expect(postsDuringDialog).toEqual([]);
    await expect(page.getByPlaceholder("Your subject line")).toHaveValue(
      `Composed subject ${timestamp}`,
    );
    await expect(htmlBody).toHaveValue(`Composed body ${timestamp}`);
    await expect(page.getByText("AI-drafted subject")).toHaveCount(0);
  });

  test("blocks generation until at least one context field is selected", async ({ page }) => {
    const timestamp = Date.now();
    const profileName = `E2E ctx profile ${timestamp}`;
    await signupAndReachDashboard(page, "ai-ctx");
    await createOrgViaUi(page, "ai-ctx", timestamp);
    await createProfileViaUi(page, profileName);

    await enableAiMode(page, 2);
    await openCompose(page);

    await expect(
      aiDraftPanel(page).getByText("Only the profile fields you tick and your instruction"),
    ).toBeVisible({ timeout: STEP_TIMEOUT });

    const contextCheckboxes = aiDraftPanel(page).locator("input[type='checkbox']");
    const checkboxCount = await contextCheckboxes.count();
    for (let index = 0; index < checkboxCount; index += 1) {
      await contextCheckboxes.nth(index).uncheck({ timeout: STEP_TIMEOUT });
    }
    await aiDraftPanel(page).getByRole("button", { name: "Generate draft" }).click({
      timeout: STEP_TIMEOUT,
    });
    await expect(
      aiDraftPanel(page).getByText("Select a profile and at least one context field."),
    ).toBeVisible({ timeout: STEP_TIMEOUT });
    await expect(page.getByText("AI-drafted subject")).toHaveCount(0);
  });

  test("reports the missing personal key for Gemini and keeps the composer text intact", async ({
    page,
  }) => {
    const timestamp = Date.now();
    const profileName = `E2E key profile ${timestamp}`;
    await signupAndReachDashboard(page, "ai-key");
    await createOrgViaUi(page, "ai-key", timestamp);
    await createProfileViaUi(page, profileName);

    await enableAiMode(page, 1);
    await page.locator("input[name='ai-provider']").nth(1).click({ timeout: STEP_TIMEOUT });
    const providerUpdateToast = page.getByText("AI settings updated.").last();
    await providerUpdateToast.waitFor({ timeout: STEP_TIMEOUT });

    await openCompose(page);
    await fillStable(
      page.getByPlaceholder("Your subject line"),
      `Key missing subject ${timestamp}`,
    );
    const htmlBody = page.getByPlaceholder("<p>Hello {{company}},</p><p>Your message here.</p>");
    await fillStable(htmlBody, `Key missing body ${timestamp}`);

    await aiDraftPanel(page).getByRole("button", { name: "Generate draft" }).click({
      timeout: STEP_TIMEOUT,
    });
    const confirmDialog = page.locator("div.fixed.inset-0.z-50");
    await confirmDialog.getByRole("button", { name: "Confirm and generate" }).click({
      timeout: STEP_TIMEOUT,
    });
    await expect(aiDraftPanel(page).getByText(/No personal API key is stored for/)).toBeVisible({
      timeout: STEP_TIMEOUT,
    });
    await expect(page.getByPlaceholder("Your subject line")).toHaveValue(
      `Key missing subject ${timestamp}`,
    );
    await expect(htmlBody).toHaveValue(`Key missing body ${timestamp}`);
    await expect(page.getByText("AI-drafted subject")).toHaveCount(0);
  });
});
