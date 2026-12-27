import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("cloudflare:workers", () => ({ env: {} }));

import { env } from "cloudflare:workers";
import {
  PADDLE_API_BASE_URLS,
  getPaddleEnvironment,
  getPaddleApiBaseUrl,
  getPaddleApiKey,
  getPaddleWebhookSecret,
} from "@/lib/paddle/config";
import { fakePaddleApiKey, fakeWebhookSecret } from "../../../helpers/fake-keys";

beforeEach(() => {
  env.PADDLE_ENVIRONMENT = undefined;
  env.PADDLE_API_KEY = undefined;
  env.PADDLE_WEBHOOK_SECRET = undefined;
});

describe("PADDLE_API_BASE_URLS", () => {
  it("maps sandbox and live hosts", () => {
    expect(PADDLE_API_BASE_URLS).toEqual({
      sandbox: "https://sandbox-api.paddle.com",
      live: "https://api.paddle.com",
    });
  });
});

describe("getPaddleEnvironment", () => {
  it("defaults to sandbox when unset", () => {
    expect(getPaddleEnvironment()).toBe("sandbox");
  });

  it("returns live for the exact live value", () => {
    env.PADDLE_ENVIRONMENT = "live";
    expect(getPaddleEnvironment()).toBe("live");
  });

  it("accepts a differently cased live value", () => {
    env.PADDLE_ENVIRONMENT = "Live";
    expect(getPaddleEnvironment()).toBe("live");
  });

  it("accepts surrounding whitespace", () => {
    env.PADDLE_ENVIRONMENT = "  sandbox  ";
    expect(getPaddleEnvironment()).toBe("sandbox");
  });

  it("throws instead of silently billing the sandbox for an unknown value", () => {
    env.PADDLE_ENVIRONMENT = "production";
    expect(() => getPaddleEnvironment()).toThrow(/PADDLE_ENVIRONMENT/);
  });
});

describe("getPaddleApiBaseUrl", () => {
  it("resolves the sandbox host by default", () => {
    expect(getPaddleApiBaseUrl()).toBe("https://sandbox-api.paddle.com");
  });

  it("resolves the live host when environment is live", () => {
    env.PADDLE_ENVIRONMENT = "live";
    expect(getPaddleApiBaseUrl()).toBe("https://api.paddle.com");
  });
});

describe("getPaddleApiKey", () => {
  it("returns null when unset", () => {
    expect(getPaddleApiKey()).toBeNull();
  });

  it("returns the configured key", () => {
    env.PADDLE_API_KEY = fakePaddleApiKey("config");
    expect(getPaddleApiKey()).toBe(fakePaddleApiKey("config"));
  });
});

describe("getPaddleWebhookSecret", () => {
  it("returns null when unset", () => {
    expect(getPaddleWebhookSecret()).toBeNull();
  });

  it("returns the configured secret", () => {
    env.PADDLE_WEBHOOK_SECRET = fakeWebhookSecret("config");
    expect(getPaddleWebhookSecret()).toBe(fakeWebhookSecret("config"));
  });
});
