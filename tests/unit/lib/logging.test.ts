import { afterEach, describe, expect, it, vi } from "vitest";
import { logError, logInfo, logWarn, redactSensitiveText, safeErrorMessage } from "@/lib/logging";
import { fakeStripeSecretKey } from "../../helpers/fake-keys";

const REDACTED_KEY = fakeStripeSecretKey("redacted");

interface LogRecord {
  level: string;
  event: string;
  timestamp: string;
  error?: { name: string; message: string; code?: string | number; status?: number };
  [key: string]: unknown;
}

function lastRecord(spy: ReturnType<typeof vi.spyOn>): LogRecord {
  const call = spy.mock.calls.at(-1);
  if (!call) throw new Error("logger was not called");
  return JSON.parse(String(call[0])) as LogRecord;
}

describe("redactSensitiveText", () => {
  it("redacts bearer tokens, api keys, JWTs, hex secrets, emails, and query credentials", () => {
    const input = [
      "proxy Bearer abc.def-123",
      "Authorization: Basic Zm9vYmFy",
      `key ${REDACTED_KEY}`,
      "jwt eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.signature123",
      "hex 0123456789abcdef0123456789abcdef0123456789abcdef",
      "mail user@example.com",
      "url https://app.test/reset?token=abc123&x=1",
      "password=hunter2",
      "postgres://user:pass@db.test/app",
    ].join(" | ");

    const redacted = redactSensitiveText(input);

    expect(redacted).not.toContain("abc.def-123");
    expect(redacted).not.toContain("Zm9vYmFy");
    expect(redacted).not.toContain(REDACTED_KEY);
    expect(redacted).not.toContain("eyJhbGciOiJIUzI1NiJ9");
    expect(redacted).not.toContain("0123456789abcdef0123456789abcdef");
    expect(redacted).not.toContain("user@example.com");
    expect(redacted).not.toContain("abc123");
    expect(redacted).not.toContain("hunter2");
    expect(redacted).not.toContain("pass@");
    expect(redacted).toContain("Bearer [redacted]");
    expect(redacted).toContain("password=[redacted]");
    expect(redacted).toContain("[redacted-email]");
  });

  it("truncates long messages", () => {
    const redacted = redactSensitiveText("x".repeat(1000));
    expect(redacted.length).toBeLessThanOrEqual(320);
    expect(redacted).toContain("[truncated]");
  });

  it("leaves harmless text unchanged", () => {
    expect(redactSensitiveText("provider request timed out")).toBe("provider request timed out");
  });
});

describe("structured logging", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("logs a serialized, redacted error without the raw object", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const error = Object.assign(
      new Error("Upstream rejected token=secret123 for user@example.com"),
      {
        code: "E_UPSTREAM",
        status: 502,
      },
    );
    error.name = "ProviderError";

    logError("send.failed", error, { messageId: "msg_1", secretField: "Bearer abc.def" });

    expect(spy).toHaveBeenCalledTimes(1);
    const serialized = String(spy.mock.calls[0]?.[0]);
    expect(spy.mock.calls[0]).toHaveLength(1);
    expect(serialized).not.toContain("secret123");
    expect(serialized).not.toContain("user@example.com");
    expect(serialized).not.toContain("abc.def");
    expect(serialized).not.toContain('"[object Object]"');

    const record = lastRecord(spy);
    expect(record).toMatchObject({
      level: "error",
      event: "send.failed",
      messageId: "msg_1",
      secretField: "Bearer [redacted]",
      error: {
        name: "ProviderError",
        message: "Upstream rejected token=[redacted] for [redacted-email]",
        code: "E_UPSTREAM",
        status: 502,
      },
    });
    expect(Number.isNaN(Date.parse(record.timestamp))).toBe(false);
  });

  it("handles string and non-error thrown values safely", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);

    logError("first", "plain secret token=abc");
    expect(lastRecord(spy).error).toEqual({
      name: "Error",
      message: "plain secret token=[redacted]",
    });

    logError("second", { nested: "value" });
    expect(lastRecord(spy).error).toEqual({
      name: "NonError",
      message: "Non-error value was thrown",
    });
    expect(String(spy.mock.calls[0]?.[0])).not.toContain("undefined");
  });

  it("omits undefined fields and logs warn/info at the matching level", () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => undefined);

    logWarn("queue.retry", { queue: "events", missing: undefined });
    const warnRecord = lastRecord(warnSpy);
    expect(warnRecord.level).toBe("warn");
    expect(warnRecord.queue).toBe("events");
    expect("missing" in warnRecord).toBe(false);
    expect("error" in warnRecord).toBe(false);

    logInfo("jobs.done", { cron: "*/5 * * * *" });
    const infoRecord = lastRecord(logSpy);
    expect(infoRecord.level).toBe("info");
    expect(infoRecord.cron).toBe("*/5 * * * *");
  });

  it("returns a redacted message through safeErrorMessage", () => {
    expect(safeErrorMessage(new Error("failed for user@example.com"))).toBe(
      "failed for [redacted-email]",
    );
    expect(safeErrorMessage("plain failure")).toBe("plain failure");
    expect(safeErrorMessage(42)).toBe("Non-error value was thrown");
  });
});
