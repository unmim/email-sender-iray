import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("cloudflare:workers", () => ({ env: {} }));

import { isBuiltinAiDisabled, resetKillSwitchCache } from "@/lib/ai/kill-switch";

const envModule = (await import("cloudflare:workers")) as unknown as {
  env: { AI_BUILTIN_KILLSWITCH?: string };
};

function setEnvValue(value: string | undefined): void {
  if (value === undefined) {
    delete envModule.env.AI_BUILTIN_KILLSWITCH;
  } else {
    envModule.env.AI_BUILTIN_KILLSWITCH = value;
  }
}

const processEnv = (globalThis as { process?: { env?: Record<string, string | undefined> } })
  .process?.env;

function setProcessEnv(value: string | undefined): void {
  if (!processEnv) return;
  if (value === undefined) {
    delete processEnv.AI_BUILTIN_KILLSWITCH;
  } else {
    processEnv.AI_BUILTIN_KILLSWITCH = value;
  }
}

describe("isBuiltinAiDisabled", () => {
  beforeEach(() => {
    resetKillSwitchCache();
    setEnvValue(undefined);
    setProcessEnv(undefined);
  });

  it("reports enabled when no kill switch variable is set", async () => {
    expect(await isBuiltinAiDisabled()).toBe(false);
  });

  it.each(["1", "true", "yes", "on", " TRUE "])("is tripped by env value '%s'", async (value) => {
    setEnvValue(value);
    expect(await isBuiltinAiDisabled()).toBe(true);
  });

  it.each(["0", "false", "no", "off", ""])("ignores non-truthy env value '%s'", async (value) => {
    setEnvValue(value);
    expect(await isBuiltinAiDisabled()).toBe(false);
  });

  it("falls back to process.env outside the Workers runtime", async () => {
    // Simulate "not on Workers" by resetting the module's env object contents —
    // reading an empty binding env must fall through to process.env.
    setProcessEnv("yes");
    expect(await isBuiltinAiDisabled()).toBe(true);
  });
});
