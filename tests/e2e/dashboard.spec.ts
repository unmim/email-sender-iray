import { test, expect } from "./fixtures";
import { createOrgViaUi, signupAndReachDashboard } from "./helpers";

test.setTimeout(180_000);

test.describe("Dashboard (unauthenticated)", () => {
  test("redirects to login when not authenticated", async ({ page }) => {
    await page.goto("/dashboard");
    await expect(page).toHaveURL(/\/login/);
  });

  test("redirects nested dashboard routes to login", async ({ page }) => {
    await page.goto("/dashboard/organizations");
    await expect(page).toHaveURL(/\/login/);
  });
});

async function signupAndGoToDashboard(page: import("@playwright/test").Page, label: string) {
  await signupAndReachDashboard(page, label);
}

test.describe("Dashboard home", () => {
  test("shows stats and journey links", async ({ page }) => {
    await signupAndGoToDashboard(page, "home");
    await expect(page.locator("h1", { hasText: "Overview" })).toBeVisible();
    // After signup, user may have no org (shows welcome status) or have org (shows stats).
    // Wait for either state to stabilize - stats load asynchronously.
    await expect(
      page.getByText("Emails sent").or(page.getByText("Welcome to ESIray. Start by")),
    ).toBeVisible({ timeout: 30000 });
    await expect(page.getByRole("heading", { name: "Send from the dashboard" })).toBeVisible();
  });
});

test.describe("Dashboard route: Organizations", () => {
  test("page loads with heading and create button", async ({ page }) => {
    await signupAndGoToDashboard(page, "orgs");
    await page.goto("/dashboard/organizations");
    await expect(page).toHaveURL(/\/dashboard\/organizations/);
    await expect(page.getByRole("heading", { name: "Organizations" })).toBeVisible();
    await expect(page.getByText("New Organization")).toBeVisible();
  });
});

test.describe("Dashboard route: API Keys", () => {
  test("page loads with heading and generate button", async ({ page }) => {
    await signupAndGoToDashboard(page, "keys");
    await page.goto("/dashboard/api-keys");
    await expect(page).toHaveURL(/\/dashboard\/api-keys/);
    await expect(page.getByRole("heading", { name: "API Keys" })).toBeVisible();
    await expect(page.getByText("Generate Key")).toBeVisible();
  });
});

test.describe("Dashboard route: Email Providers", () => {
  test("page loads with heading and add button", async ({ page }) => {
    await signupAndGoToDashboard(page, "prov");
    await page.goto("/dashboard/email-providers");
    await expect(page).toHaveURL(/\/dashboard\/email-providers/);
    await expect(page.getByRole("heading", { name: "Email Providers" })).toBeVisible();
    await expect(page.getByText("Add Provider")).toBeVisible();
  });
});

test.describe("Dashboard route: Routing Rules", () => {
  test("page loads with heading and add button", async ({ page }) => {
    await signupAndGoToDashboard(page, "route");
    await page.goto("/dashboard/routing-rules");
    await expect(page).toHaveURL(/\/dashboard\/routing-rules/);
    await expect(page.getByRole("heading", { name: "Routing Rules" })).toBeVisible();
    await expect(page.getByText("Add Rule")).toBeVisible();
  });
});

test.describe("Dashboard route: Sending Domains", () => {
  test("page loads with heading and add button", async ({ page }) => {
    await signupAndGoToDashboard(page, "domain");
    await page.goto("/dashboard/sending-domains");
    await expect(page).toHaveURL(/\/dashboard\/sending-domains/);
    await expect(page.getByRole("heading", { name: "Sending Domains" })).toBeVisible();
    await expect(page.getByText("Add Domain")).toBeVisible();
  });
});

test.describe("Dashboard route: Delivery History", () => {
  test("page loads with heading", async ({ page }) => {
    await signupAndGoToDashboard(page, "msg");
    await page.goto("/dashboard/email-messages");
    await expect(page).toHaveURL(/\/dashboard\/email-messages/);
    await expect(page.getByRole("heading", { name: "Delivery History" })).toBeVisible();
  });
});

test.describe("Dashboard route: Suppressions", () => {
  test("page loads with heading and add button", async ({ page }) => {
    await signupAndGoToDashboard(page, "sup");
    await page.goto("/dashboard/suppressions");
    await expect(page).toHaveURL(/\/dashboard\/suppressions/);
    await expect(page.getByRole("heading", { name: "Suppressions" })).toBeVisible();
    await expect(page.getByText("Add Suppression")).toBeVisible();
  });
});

test.describe("Dashboard route: Webhook Endpoints", () => {
  test("page loads with heading and add button", async ({ page }) => {
    await signupAndGoToDashboard(page, "hook");
    await page.goto("/dashboard/webhook-endpoints");
    await expect(page).toHaveURL(/\/dashboard\/webhook-endpoints/);
    await expect(page.getByRole("heading", { name: "Webhook Endpoints" })).toBeVisible();
    await expect(page.getByText("Add Endpoint")).toBeVisible();
  });
});

test.describe("Dashboard route: Usage", () => {
  test("page loads without crashing", async ({ page }) => {
    await signupAndGoToDashboard(page, "use");
    await page.goto("/dashboard/usage");
    await expect(page).toHaveURL(/\/dashboard\/usage/);
    await expect(page.getByRole("heading", { name: "Usage & Billing" })).toBeVisible({
      timeout: 10000,
    });
  });
});

test.describe("Dashboard route: Plans", () => {
  test("page loads with heading", async ({ page }) => {
    await signupAndGoToDashboard(page, "plan");
    await page.goto("/dashboard/plans");
    await expect(page).toHaveURL(/\/dashboard\/plans/);
    await expect(page.getByRole("heading", { name: "Plans" })).toBeVisible();
  });
});

test.describe("Dashboard route: Audit Logs", () => {
  test("page loads with heading", async ({ page }) => {
    await signupAndGoToDashboard(page, "audit");
    await page.goto("/dashboard/audit-logs");
    await expect(page).toHaveURL(/\/dashboard\/audit-logs/);
    await expect(page.getByRole("heading", { name: "Audit Logs" })).toBeVisible();
  });
});

test.describe("Dashboard route: Settings", () => {
  test("page loads with heading and account info", async ({ page }) => {
    await signupAndGoToDashboard(page, "set");
    await page.goto("/dashboard/settings");
    await expect(page).toHaveURL(/\/dashboard\/settings/);
    await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible();
  });
});

test.describe("Organization selection", () => {
  test("keeps working in the organization the user created on other pages", async ({ page }) => {
    const timestamp = Date.now();
    await signupAndGoToDashboard(page, "org-switch");
    await createOrgViaUi(page, "active", timestamp);

    await page.goto("/dashboard/usage");
    await expect(page.getByRole("heading", { name: "Usage & Billing" })).toBeVisible({
      timeout: 30000,
    });

    const organizationSelect = page.getByLabel("Organization");
    await expect(organizationSelect).toHaveValue(/^[0-9a-f-]{36}$/);
    await expect(organizationSelect).toContainText(`E2E active ${timestamp}`);
  });
});
