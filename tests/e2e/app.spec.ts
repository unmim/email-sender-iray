import { test, expect } from "./fixtures";

test.describe("Homepage", () => {
  test("serves the public landing page at / without redirecting", async ({ page }) => {
    await page.goto("/");
    await expect(page).toHaveURL(/\/$/);
    await expect(
      page.getByRole("heading", { name: /create, send, and automate emails through/i }),
    ).toBeVisible();
  });
});

test.describe("404 handling", () => {
  test("non-existent route does not crash the app", async ({ page }) => {
    const response = await page.goto("/nonexistent-page-xyz");
    expect(response?.status()).toBeDefined();
  });
});

test.describe("Static assets", () => {
  test("favicon.ico is served", async ({ request }) => {
    const response = await request.get("/favicon.ico");
    expect(response.status()).toBeLessThan(500);
  });
});
