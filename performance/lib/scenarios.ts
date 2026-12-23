import type { ScenarioContext } from "./collect.ts";

export interface ScenarioDefinition {
  key: string;
  name: string;
  requiresAdmin: boolean;
  run: (ctx: ScenarioContext, admin: { email: string; password: string } | null) => Promise<void>;
}

const PASSWORD = "perf-test-pass-123";

function randomEmail(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.floor(Math.random() * 10000)}@perf-test.local`;
}

async function fillLogin(
  page: ScenarioContext["page"],
  email: string,
  password: string,
): Promise<void> {
  await page.fill('input[type="email"]', email);
  await page.fill('input[type="password"]', password);
}

async function fillSignup(
  page: ScenarioContext["page"],
  name: string,
  email: string,
  password: string,
): Promise<void> {
  await page.fill('input[autocomplete="name"]', name);
  await page.fill('input[type="email"]', email);
  const passwords = page.locator('input[type="password"]');
  await passwords.nth(0).fill(password);
  await passwords.nth(1).fill(password);
}

async function signUp(ctx: ScenarioContext, email: string): Promise<void> {
  await ctx.goto("/signup");
  await fillSignup(ctx.page, "Perf Tester", email, PASSWORD);
  await ctx.page.click('button[type="submit"]');
  await ctx.waitForDashboard();
}

async function signOut(ctx: ScenarioContext): Promise<void> {
  await ctx.page.click('button[aria-label="Account menu"]');
  await ctx.page.click('button:has-text("Sign out")');
  await ctx.page.waitForURL("**/login", { timeout: 20000 }).catch(() => {
    throw new Error("sign-out did not return to the login page");
  });
  await ctx.settle();
}

const scenarioA: ScenarioDefinition = {
  key: "A",
  name: "A-landing",
  requiresAdmin: false,
  run: async (ctx) => {
    await ctx.goto("/");
  },
};

const scenarioB: ScenarioDefinition = {
  key: "B",
  name: "B-public-navigation",
  requiresAdmin: false,
  run: async (ctx) => {
    await ctx.goto("/");
    await ctx.clickNav('header nav a:has-text("Pricing")');
    await ctx.clickNav('header nav a:has-text("Contact")');
    await ctx.clickNav('header nav a:has-text("Docs")');
  },
};

const scenarioC: ScenarioDefinition = {
  key: "C",
  name: "C-authentication",
  requiresAdmin: false,
  run: async (ctx) => {
    const email = randomEmail("perf-c");
    await ctx.goto("/login");
    await fillLogin(ctx.page, email, "wrong-password");
    await ctx.page.click('button[type="submit"]');
    await ctx.settle();
    await signUp(ctx, email);
    await signOut(ctx);
    await fillLogin(ctx.page, email, PASSWORD);
    await ctx.page.click('button[type="submit"]');
    await ctx.waitForDashboard();
  },
};

const scenarioD: ScenarioDefinition = {
  key: "D",
  name: "D-authenticated-navigation",
  requiresAdmin: false,
  run: async (ctx) => {
    await signUp(ctx, randomEmail("perf-d"));
    await ctx.clickNav('aside a:has-text("Delivery History")');
    await ctx.goto("/pricing");
    await ctx.goto("/dashboard/usage");
  },
};

const scenarioE: ScenarioDefinition = {
  key: "E",
  name: "E-compose-load",
  requiresAdmin: false,
  run: async (ctx) => {
    await signUp(ctx, randomEmail("perf-e"));
    await ctx.goto("/dashboard/email-messages/compose");
  },
};

const scenarioF: ScenarioDefinition = {
  key: "F",
  name: "F-providers-page",
  requiresAdmin: true,
  run: async (ctx, admin) => {
    if (admin === null) {
      throw new Error("scenario F requires admin credentials");
    }
    await ctx.goto("/login");
    await fillLogin(ctx.page, admin.email, admin.password);
    await ctx.page.click('button[type="submit"]');
    await ctx.waitForDashboard();
    await ctx.goto("/dashboard/email-providers");
    await ctx.goto("/dashboard/sending-domains");
  },
};

export const SCENARIOS: readonly ScenarioDefinition[] = [
  scenarioA,
  scenarioB,
  scenarioC,
  scenarioD,
  scenarioE,
  scenarioF,
];

export function getScenario(key: string): ScenarioDefinition | null {
  return SCENARIOS.find((scenario) => scenario.key === key) ?? null;
}
