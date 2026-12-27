import { expect, type Locator, type Page } from "@playwright/test";
import { fakeResendApiKey } from "../helpers/fake-keys";

const STEP_TIMEOUT_MS = 15000;
const SETUP_STEP_TIMEOUT_MS = 30000;

export async function eventually<T>(action: () => Promise<T>, timeoutMs = 150000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  let lastError: unknown = new Error("eventually: timed out without success");
  while (Date.now() < deadline) {
    try {
      return await action();
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError;
}

export interface E2ECredentials {
  email: string;
  password: string;
}

export async function gotoReady(page: Page, url: string): Promise<void> {
  await page.goto(url);
  await page.waitForFunction(
    () => {
      const form = document.querySelector("form");
      return !!form && Object.keys(form).some((key) => key.startsWith("__reactFiber"));
    },
    { timeout: STEP_TIMEOUT_MS },
  );
}

export async function fillStable(
  locator: Locator,
  value: string,
  timeoutMs = STEP_TIMEOUT_MS,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  let lastError: unknown = new Error(`fillStable: value never stabilized for ${value}`);
  while (Date.now() < deadline) {
    await locator.fill(value, { timeout: STEP_TIMEOUT_MS });
    try {
      await expect(locator).toHaveValue(value, { timeout: 2000 });
      return;
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError;
}

export async function signupAndReachDashboard(page: Page, label: string): Promise<E2ECredentials> {
  const timestamp = Date.now();
  const email = `e2e-${label}-${timestamp}@test.com`;
  const password = "TestPassword123!";
  await eventually(async () => {
    if (!page.url().includes("/signup")) {
      await gotoReady(page, "/signup");
    }
    await fillStable(page.locator("input[autocomplete='name']"), `${label} User`);
    await fillStable(page.locator("input[autocomplete='email']"), email);
    await fillStable(page.locator("input[autocomplete='new-password']").first(), password);
    await fillStable(page.locator("input[autocomplete='new-password']").nth(1), password);
    await page.locator("button[type='submit']").click({ timeout: STEP_TIMEOUT_MS });
    await page.waitForURL(/\/dashboard/, { timeout: STEP_TIMEOUT_MS });
  });
  return { email, password };
}

export async function signOutViaMenu(page: Page): Promise<void> {
  await eventually(async () => {
    const menuButton = page.getByRole("button", { name: "Account menu", exact: true });
    const isExpanded = await menuButton.getAttribute("aria-expanded");
    if (isExpanded === "true") {
      // Menu is already open, click the sign out button directly
      await page.getByRole("button", { name: "Sign out" }).click({ timeout: STEP_TIMEOUT_MS });
    } else {
      await menuButton.click({ timeout: STEP_TIMEOUT_MS });
      await page.getByRole("button", { name: "Sign out" }).click({ timeout: STEP_TIMEOUT_MS });
    }
    await page.waitForURL(/\/login/, { timeout: STEP_TIMEOUT_MS });
  });
}

export async function loginWithCredentials(
  page: Page,
  email: string,
  password: string,
): Promise<void> {
  await eventually(async () => {
    if (!page.url().includes("/login")) {
      await gotoReady(page, "/login");
    }
    await fillStable(page.locator("input[autocomplete='email']"), email);
    await fillStable(page.locator("input[autocomplete='current-password']"), password);
    await page.locator("button[type='submit']").click({ timeout: STEP_TIMEOUT_MS });
    await page.waitForURL(/\/dashboard/, { timeout: STEP_TIMEOUT_MS });
  });
}

/**
 * Creates a dedicated organization for a test.
 *
 * The organization name is matched through the table cell, not through
 * `getByText`: once an account owns more than one organization the dashboard
 * renders an organization `<select>`, so the same name also exists as an
 * `<option>` and a text match would violate Playwright's strict mode.
 */
export async function createOrgViaUi(page: Page, label: string, timestamp: number): Promise<void> {
  const orgName = `E2E ${label} ${timestamp}`;
  await page.goto("/dashboard/organizations");
  const orgCell = page.getByRole("cell", { name: orgName, exact: true });
  await eventually(async () => {
    if (await orgCell.isVisible()) {
      return;
    }
    await page
      .getByRole("button", { name: "New Organization" })
      .click({ timeout: SETUP_STEP_TIMEOUT_MS });
    const modal = page.locator("div.fixed.inset-0.z-50");
    await fillStable(modal.getByPlaceholder("My Organization"), orgName);
    await fillStable(modal.getByPlaceholder("my-organization"), `e2e-${label}-${timestamp}`);
    await modal
      .getByRole("button", { name: "Create", exact: true })
      .click({ timeout: SETUP_STEP_TIMEOUT_MS });
    await expect(orgCell).toBeVisible({ timeout: SETUP_STEP_TIMEOUT_MS });
  });
}

export async function addDomainViaUi(page: Page, domain: string): Promise<void> {
  await page.goto("/dashboard/sending-domains");
  await eventually(async () => {
    if (await page.getByText(domain).isVisible()) {
      return;
    }
    await page.getByRole("button", { name: "Add Domain" }).click({
      timeout: SETUP_STEP_TIMEOUT_MS,
    });
    const modal = page.locator("div.fixed.inset-0.z-50");
    await fillStable(modal.getByPlaceholder("mail.yourapp.com"), domain);
    await modal
      .getByRole("button", { name: "Add Domain" })
      .click({ timeout: SETUP_STEP_TIMEOUT_MS });
    await expect(page.getByText(domain)).toBeVisible({ timeout: SETUP_STEP_TIMEOUT_MS });
  });
}

export async function addProviderViaUi(page: Page): Promise<void> {
  await page.goto("/dashboard/email-providers");
  await eventually(async () => {
    if (await page.getByText("E2E Resend").isVisible()) {
      return;
    }
    await page.getByRole("button", { name: "Add Provider" }).click({
      timeout: SETUP_STEP_TIMEOUT_MS,
    });
    const modal = page.locator("div.fixed.inset-0.z-50");
    await modal.locator("select").selectOption(
      { label: "Resend" },
      {
        timeout: SETUP_STEP_TIMEOUT_MS,
      },
    );
    await fillStable(modal.getByPlaceholder("My Account"), "E2E Resend");
    await fillStable(modal.getByPlaceholder("re_..."), fakeResendApiKey("e2e"));
    await modal
      .getByRole("button", { name: "Add Provider" })
      .click({ timeout: SETUP_STEP_TIMEOUT_MS });
    await expect(page.getByText("E2E Resend")).toBeVisible({ timeout: SETUP_STEP_TIMEOUT_MS });
  });
}
