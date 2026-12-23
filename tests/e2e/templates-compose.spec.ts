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

test.describe("Email templates", () => {
  test("creates a template, previews the default, and isolates orgs", async ({ page, browser }) => {
    await page.setViewportSize({ width: 1280, height: 2000 });
    const timestamp = Date.now();
    await signupAndReachDashboard(page, "template");
    await createOrgViaUi(page, "template", timestamp);

    await page.goto("/dashboard/templates");
    await expect(page.getByRole("heading", { name: "Email Templates" })).toBeVisible({
      timeout: STEP_TIMEOUT,
    });
    await expect(page.getByText("Default ESIray Template")).toBeVisible({
      timeout: STEP_TIMEOUT,
    });

    await eventually(async () => {
      if (await page.getByText("E2E Welcome").isVisible()) {
        return;
      }
      // Close any existing modal first
      const existingModal = page.locator("div.fixed.inset-0.z-50");
      if (await existingModal.isVisible()) {
        await page.keyboard.press("Escape");
        await expect(existingModal).toBeHidden({ timeout: 5000 });
      }
      // Use the header "Create template" button (first one) to avoid ambiguity
      await page
        .getByRole("button", { name: "Create template" })
        .first()
        .click({ timeout: STEP_TIMEOUT });
      const modal = page.locator("div.fixed.inset-0.z-50");
      await fillStable(modal.getByPlaceholder("Welcome Email"), "E2E Welcome");
      await fillStable(modal.getByPlaceholder("Welcome to {{company}}"), "E2E Subject");
      await fillStable(
        modal.locator("textarea").nth(0),
        "<div><h1>E2E header</h1>{{content}}</div>",
      );
      // Click with force to bypass viewport check (modal button should now be in viewport)
      await modal
        .getByRole("button", { name: "Create template" })
        .click({ timeout: STEP_TIMEOUT, force: true });
      await expect(page.getByText("E2E Welcome")).toBeVisible({ timeout: STEP_TIMEOUT });
    }, 120000);

    const templateRow = page.locator("tr", { hasText: "E2E Welcome" });
    await templateRow.getByRole("button", { name: "Preview" }).click({ timeout: STEP_TIMEOUT });
    const previewFrame = page.frameLocator('iframe[title="Email preview"]');
    // Wait for iframe to load
    await page.waitForLoadState("networkidle");
    await expect(previewFrame.getByText("E2E header")).toBeVisible({ timeout: STEP_TIMEOUT });
    await page.keyboard.press("Escape");

    const secondContext = await browser.newContext();
    const secondPage = await secondContext.newPage();
    try {
      await signupAndReachDashboard(secondPage, "template-b");
      await createOrgViaUi(secondPage, "template-b", timestamp);
      await secondPage.goto("/dashboard/templates");
      await expect(secondPage.getByText("No custom templates yet.")).toBeVisible({
        timeout: STEP_TIMEOUT,
      });
      await expect(secondPage.getByText("E2E Welcome")).toHaveCount(0);
    } finally {
      await secondContext.close();
    }
  });
});

test.describe("Compose and send", () => {
  test("composes with a template, previews, sends and lands in history", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 2000 });
    const timestamp = Date.now();
    const domain = `e2e-${timestamp}.example.com`;
    const subject = `E2E compose subject ${timestamp}`;
    const bodyText = `E2E compose body ${timestamp}`;

    await signupAndReachDashboard(page, "compose");
    await createOrgViaUi(page, "compose", timestamp);
    await addDomainViaUi(page, domain);
    await addProviderViaUi(page);

    await page.goto("/dashboard/templates");
    await eventually(async () => {
      if (await page.getByText("E2E Compose Template").isVisible()) {
        return;
      }
      // Close any existing modal first
      const existingModal = page.locator("div.fixed.inset-0.z-50");
      if (await existingModal.isVisible()) {
        await page.keyboard.press("Escape");
        await expect(existingModal).toBeHidden({ timeout: 5000 });
      }
      await page
        .getByRole("button", { name: "Create template" })
        .first()
        .click({ timeout: STEP_TIMEOUT });
      const modal = page.locator("div.fixed.inset-0.z-50");
      await fillStable(modal.getByPlaceholder("Welcome Email"), "E2E Compose Template");
      await fillStable(
        modal.locator("textarea").nth(0),
        "<div><h2>E2E wrapper</h2>{{content}}</div>",
      );
      await modal
        .getByRole("button", { name: "Create template" })
        .click({ timeout: STEP_TIMEOUT, force: true });
      await expect(page.getByText("E2E Compose Template")).toBeVisible({
        timeout: STEP_TIMEOUT,
      });
    });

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
      await fillStable(page.locator("textarea").nth(1), `<p>${bodyText}</p>`);
      await page
        .getByRole("combobox", { name: "Template" })
        .selectOption({ label: "E2E Compose Template" }, { timeout: STEP_TIMEOUT });

      await page.getByRole("button", { name: "Refresh" }).click({ timeout: STEP_TIMEOUT });
      const previewFrame = page.frameLocator('iframe[title="Email preview"]');
      await expect(previewFrame.getByText("E2E wrapper")).toBeVisible({
        timeout: STEP_TIMEOUT,
      });
      await expect(previewFrame.getByText(bodyText)).toBeVisible({ timeout: STEP_TIMEOUT });

      await page.getByRole("button", { name: "Send Email" }).click({ timeout: STEP_TIMEOUT });
      await expect(page.getByText("Last send")).toBeVisible({ timeout: 60000 });
    });

    await page.goto("/dashboard/email-messages");
    await expect(page.getByText(subject)).toBeVisible({ timeout: 30000 });
  });

  test("keeps the compose subject in step with the selected template", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 2000 });
    const timestamp = Date.now();
    const domain = `e2e-subject-${timestamp}.example.com`;

    await signupAndReachDashboard(page, "compose-subject");
    await createOrgViaUi(page, "compose-subject", timestamp);
    await addDomainViaUi(page, domain);

    const createTemplate = async (name: string, subject: string) => {
      await page.goto("/dashboard/templates");
      await eventually(async () => {
        if (await page.getByText(name).isVisible()) {
          return;
        }
        const existingModal = page.locator("div.fixed.inset-0.z-50");
        if (await existingModal.isVisible()) {
          await page.keyboard.press("Escape");
          await expect(existingModal).toBeHidden({ timeout: 5000 });
        }
        await page
          .getByRole("button", { name: "Create template" })
          .first()
          .click({ timeout: STEP_TIMEOUT });
        const modal = page.locator("div.fixed.inset-0.z-50");
        await fillStable(modal.getByPlaceholder("Welcome Email"), name);
        await fillStable(modal.getByPlaceholder("Welcome to {{company}}"), subject);
        await fillStable(modal.locator("textarea").nth(0), "<div>{{content}}</div>");
        await modal
          .getByRole("button", { name: "Create template" })
          .click({ timeout: STEP_TIMEOUT, force: true });
        await expect(page.getByText(name)).toBeVisible({ timeout: STEP_TIMEOUT });
      });
    };

    await createTemplate("E2E Alpha Template", "E2E Subject Alpha");
    await createTemplate("E2E Beta Template", "E2E Subject Beta");

    await page.goto("/dashboard/email-messages/compose");
    await expect(page.getByRole("heading", { name: "Compose Email" })).toBeVisible({
      timeout: STEP_TIMEOUT,
    });

    const subjectInput = page.getByPlaceholder("Your subject line");
    const templateSelect = page.getByRole("combobox", { name: "Template" });

    await eventually(async () => {
      await templateSelect.selectOption({ label: "E2E Alpha Template" }, { timeout: STEP_TIMEOUT });
      await expect(subjectInput).toHaveValue("E2E Subject Alpha", { timeout: STEP_TIMEOUT });

      await templateSelect.selectOption({ label: "E2E Beta Template" }, { timeout: STEP_TIMEOUT });
      await expect(subjectInput).toHaveValue("E2E Subject Beta", { timeout: STEP_TIMEOUT });

      await fillStable(subjectInput, "E2E custom subject");
      await templateSelect.selectOption({ label: "E2E Alpha Template" }, { timeout: STEP_TIMEOUT });
      await expect(subjectInput).toHaveValue("E2E custom subject", { timeout: STEP_TIMEOUT });
    });
  });

  test("previews a plain-text-only body as the message content", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 2000 });
    const timestamp = Date.now();
    const domain = `e2e-text-${timestamp}.example.com`;
    const bodyText = `E2E plain text body ${timestamp}`;

    await signupAndReachDashboard(page, "compose-text");
    await createOrgViaUi(page, "compose-text", timestamp);
    await addDomainViaUi(page, domain);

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
      await fillStable(page.getByPlaceholder("Your subject line"), `E2E text ${timestamp}`);
      await fillStable(page.getByLabel("Plain-text body (optional)"), bodyText);

      await page.getByRole("button", { name: "Refresh" }).click({ timeout: STEP_TIMEOUT });
      const previewFrame = page.frameLocator('iframe[title="Email preview"]');
      await expect(previewFrame.getByText(bodyText)).toBeVisible({ timeout: STEP_TIMEOUT });
      await expect(previewFrame.getByText("preview of your message body")).toHaveCount(0, {
        timeout: STEP_TIMEOUT,
      });
    });
  });

  test("mirrors an HTML-only body into the plain-text preview", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 2000 });
    const timestamp = Date.now();
    const domain = `e2e-html-${timestamp}.example.com`;
    const bodyText = `E2E html body ${timestamp}`;

    await signupAndReachDashboard(page, "compose-html");
    await createOrgViaUi(page, "compose-html", timestamp);
    await addDomainViaUi(page, domain);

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
      await fillStable(page.getByPlaceholder("Your subject line"), `E2E html ${timestamp}`);
      await fillStable(page.getByLabel("HTML body"), `<p>${bodyText}</p>`);

      await page.getByRole("button", { name: "Refresh" }).click({ timeout: STEP_TIMEOUT });
      await page.getByRole("tab", { name: "Plain text" }).click({ timeout: STEP_TIMEOUT });
      await expect(page.getByRole("tabpanel")).toContainText(bodyText, { timeout: STEP_TIMEOUT });
      await expect(page.getByRole("tabpanel")).not.toContainText("<p>", { timeout: STEP_TIMEOUT });
    });
  });
});
