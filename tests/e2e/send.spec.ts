import { test, expect } from "./fixtures";
import { createOrgViaUi, eventually, fillStable, signupAndReachDashboard } from "./helpers";
import { fakeResendApiKey, fakeStripeSecretKey } from "../helpers/fake-keys";

test.setTimeout(180_000);

test.describe("POST /api/v1/send authentication", () => {
  test("returns 401 without an API key", async ({ request }) => {
    const response = await request.post("/api/v1/send", {
      data: {
        from: "sender@example.com",
        to: ["recipient@example.com"],
        subject: "Hello",
        text: "Hello",
      },
    });

    expect(response.status()).toBe(401);
  });

  test("returns 401 with an invalid API key", async ({ request }) => {
    const response = await request.post("/api/v1/send", {
      headers: { Authorization: `Bearer ${fakeStripeSecretKey("invalid")}` },
      data: {
        from: "sender@example.com",
        to: ["recipient@example.com"],
        subject: "Hello",
        text: "Hello",
      },
    });

    expect(response.status()).toBe(401);
  });
});

test.describe("Provisioned send flow", () => {
  test("provisions org, domain, provider, and key, then accepts a send", async ({
    page,
    request,
  }) => {
    const timestamp = Date.now();
    const domain = `e2e-${timestamp}.example.com`;
    const subject = `E2E send ${timestamp}`;

    await signupAndReachDashboard(page, "send");

    await createOrgViaUi(page, "org", timestamp);

    await page.goto("/dashboard/sending-domains");
    await eventually(async () => {
      if (await page.getByText(domain).isVisible()) {
        return;
      }
      await page.getByRole("button", { name: "Add Domain" }).click({ timeout: 15000 });
      const modal = page.locator("div.fixed.inset-0.z-50");
      await fillStable(modal.getByPlaceholder("mail.yourapp.com"), domain);
      await modal.getByRole("button", { name: "Add Domain" }).click({ timeout: 15000 });
      await expect(page.getByText(domain)).toBeVisible({ timeout: 15000 });
    });

    await page.goto("/dashboard/email-providers");
    await eventually(async () => {
      if (await page.getByText("E2E Resend").isVisible()) {
        return;
      }
      await page.getByRole("button", { name: "Add Provider" }).click({ timeout: 15000 });
      const modal = page.locator("div.fixed.inset-0.z-50");
      await modal.locator("select").selectOption({ label: "Resend" }, { timeout: 15000 });
      await fillStable(modal.getByPlaceholder("My Account"), "E2E Resend");
      await fillStable(modal.getByPlaceholder("re_..."), fakeResendApiKey("e2e"));
      await modal.getByRole("button", { name: "Add Provider" }).click({ timeout: 15000 });
      await expect(page.getByText("E2E Resend")).toBeVisible({ timeout: 15000 });
    });

    await page.goto("/dashboard/api-keys");
    const apiKey = await eventually(async () => {
      await page.getByRole("button", { name: "Generate Key" }).click({ timeout: 15000 });
      const modal = page.locator("div.fixed.inset-0.z-50");
      await fillStable(modal.getByPlaceholder("Production Key"), "E2E Send Key");
      await modal.getByRole("button", { name: "Generate" }).click({ timeout: 15000 });
      const keyAlert = page.locator("span.font-mono").first();
      await expect(keyAlert).toBeVisible({ timeout: 15000 });
      const keyText = (await keyAlert.textContent())?.trim() ?? "";
      expect(keyText).toMatch(/^sk_live_/);
      return keyText;
    });

    const authHeaders = { Authorization: `Bearer ${apiKey}` };

    const invalidResponse = await request.post("/api/v1/send", {
      headers: authHeaders,
      data: {
        from: `sender@${domain}`,
        to: [`recipient@${domain}`],
        text: "Missing subject",
      },
    });
    expect(invalidResponse.status()).toBe(400);

    const sendResponse = await request.post("/api/v1/send", {
      headers: authHeaders,
      data: {
        from: `sender@${domain}`,
        to: [`recipient@${domain}`],
        subject,
        text: "Hello from E2E",
        idempotency_key: `e2e-${timestamp}`,
      },
    });
    expect(sendResponse.status()).toBe(200);
    const sendBody = await sendResponse.json();
    expect(sendBody.id).toBeTruthy();
    expect(typeof sendBody.status).toBe("string");

    await page.goto("/dashboard/email-messages");
    await expect(page.getByText(subject)).toBeVisible({ timeout: 30000 });
  });
});
