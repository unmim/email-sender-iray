import { test, expect } from "./fixtures";
import {
  eventually,
  fillStable,
  gotoReady,
  signupAndReachDashboard,
  signOutViaMenu,
  loginWithCredentials,
} from "./helpers";

test.setTimeout(180_000);

test.describe("Auth pages render", () => {
  test("login page renders email/password inputs and submit button", async ({ page }) => {
    await page.goto("/login");
    await expect(page.locator("input[autocomplete='email']")).toBeVisible();
    await expect(page.locator("input[autocomplete='current-password']")).toBeVisible();
    await expect(page.locator("button[type='submit']")).toBeVisible();
  });

  test("signup page renders name/email/password/confirm inputs", async ({ page }) => {
    await page.goto("/signup");
    await expect(page.locator("input[autocomplete='name']")).toBeVisible();
    await expect(page.locator("input[autocomplete='email']")).toBeVisible();
    await expect(page.locator("input[autocomplete='new-password']").first()).toBeVisible();
    await expect(page.locator("button[type='submit']")).toBeVisible();
  });

  test("login page has link to signup", async ({ page }) => {
    await page.goto("/login");
    const signupLink = page.locator("a[href='/signup']").first();
    await expect(signupLink).toBeVisible();
  });

  test("signup page has link to login", async ({ page }) => {
    await page.goto("/signup");
    const loginLink = page.locator("a[href='/login']").first();
    await expect(loginLink).toBeVisible();
  });
});

test.describe("Unauthenticated access", () => {
  test("redirects /dashboard to /login", async ({ page }) => {
    await page.goto("/dashboard");
    await expect(page).toHaveURL(/\/login/);
  });

  test("serves the public landing page at / without redirecting", async ({ page }) => {
    await page.goto("/");
    await expect(page).toHaveURL(/\/$/);
    await expect(
      page.getByRole("heading", { name: /create, send, and automate emails through/i }),
    ).toBeVisible();
  });

  test("does not redirect /login when logged out", async ({ page }) => {
    await page.goto("/login");
    await expect(page).toHaveURL(/\/login/);
  });

  test("does not redirect /signup when logged out", async ({ page }) => {
    await page.goto("/signup");
    await expect(page).toHaveURL(/\/signup/);
  });

  const protectedRoutes = [
    "/dashboard/organizations",
    "/dashboard/api-keys",
    "/dashboard/email-providers",
    "/dashboard/routing-rules",
    "/dashboard/sending-domains",
    "/dashboard/email-messages",
    "/dashboard/suppressions",
    "/dashboard/webhook-endpoints",
    "/dashboard/usage",
    "/dashboard/plans",
    "/dashboard/audit-logs",
    "/dashboard/settings",
  ];

  for (const route of protectedRoutes) {
    test(`redirects ${route} to /login`, async ({ page }) => {
      await page.goto(route);
      await expect(page).toHaveURL(/\/login/);
    });
  }
});

test.describe("Signup flow", () => {
  test("shows validation error when passwords do not match", async ({ page }) => {
    await eventually(async () => {
      await gotoReady(page, "/signup");

      const email = `e2e-${Date.now()}@test.com`;
      await fillStable(page.locator("input[autocomplete='name']"), "Test User");
      await fillStable(page.locator("input[autocomplete='email']"), email);
      await fillStable(page.locator("input[autocomplete='new-password']").first(), "Password123!");
      await fillStable(
        page.locator("input[autocomplete='new-password']").nth(1),
        "DifferentPassword!",
      );

      await page.locator("button[type='submit']").click({ timeout: 15000 });

      await expect(page.getByText("Passwords do not match")).toBeVisible({ timeout: 5000 });
    });
  });

  test("can sign up with valid credentials and reach dashboard", async ({ page }) => {
    await signupAndReachDashboard(page, "signup");
    await expect(page).toHaveURL(/\/dashboard/);
  });
});

test.describe("Login flow", () => {
  test("shows error on invalid credentials", async ({ page }) => {
    await eventually(async () => {
      await gotoReady(page, "/login");

      await fillStable(page.locator("input[autocomplete='email']"), "nonexistent@test.com");
      await fillStable(page.locator("input[autocomplete='current-password']"), "WrongPassword123!");

      await page.locator("button[type='submit']").click({ timeout: 15000 });

      await expect(page.locator("text=/invalid|error|wrong/i")).toBeVisible({ timeout: 10000 });
    });
  });

  test("can log in with valid credentials after signing up", async ({ page }) => {
    const { email, password } = await signupAndReachDashboard(page, "login");

    await signOutViaMenu(page);
    await loginWithCredentials(page, email, password);

    await expect(page).toHaveURL(/\/dashboard/);
  });
});

test.describe("Logout flow", () => {
  test("signs out from the dashboard and requires login again", async ({ page }) => {
    await signupAndReachDashboard(page, "logout");

    await signOutViaMenu(page);
    await expect(page).toHaveURL(/\/login/);

    await page.goto("/dashboard");
    await expect(page).toHaveURL(/\/login/);
  });
});

test.describe("API endpoints respond", () => {
  test("auth session endpoint returns response", async ({ request }) => {
    const response = await request.get("/api/auth/get-session");
    expect(response.status()).toBeDefined();
  });

  test("auth sign-in endpoint responds to POST", async ({ request }) => {
    const response = await request.post("/api/auth/sign-in/email", {
      data: {
        email: "test@test.com",
        password: "password",
      },
    });
    expect(response.status()).toBeDefined();
  });
});
