import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { sendTransactionalEmail } from "@/lib/email/delivery";
import type { TransactionalEmail } from "@/lib/email/types";

const MESSAGE: TransactionalEmail = {
  to: "customer@esiray.test",
  subject: "Reset your ESIray password",
  text: "https://esiray.test/reset-password?token=reset-token-value",
  html: "<p>reset</p>",
};

let warn: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
});

afterEach(() => {
  warn.mockRestore();
});

describe("sendTransactionalEmail", () => {
  it("reports unavailable without calling a binding", async () => {
    const send = vi.fn();

    const result = await sendTransactionalEmail(MESSAGE, { EMAIL: undefined });

    expect(result).toEqual({ status: "unavailable", reason: "binding-not-configured" });
    expect(send).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith(
      "[email] transactional email not sent: binding-not-configured",
    );
  });

  it("sends through the configured binding", async () => {
    const send = vi.fn(async () => ({ messageId: "msg_9" }));

    const result = await sendTransactionalEmail(MESSAGE, {
      EMAIL: { send },
      EMAIL_FROM: "security@mail.esiray.app",
    });

    expect(result).toEqual({ status: "sent", providerMessageId: "msg_9" });
    expect(send).toHaveBeenCalledTimes(1);
    expect(warn).not.toHaveBeenCalled();
  });

  it("logs a failure code without logging the message body or token", async () => {
    const send = vi.fn(async () => {
      throw Object.assign(new Error("boom"), { code: "E_DELIVERY" });
    });

    const result = await sendTransactionalEmail(MESSAGE, {
      EMAIL: { send },
      EMAIL_FROM: "security@mail.esiray.app",
    });

    expect(result).toEqual({ status: "failed", code: "E_DELIVERY" });
    expect(warn).toHaveBeenCalledWith("[email] transactional email delivery failed: E_DELIVERY");

    const logged = warn.mock.calls.flat().join(" ");
    expect(logged).not.toContain("reset-token-value");
    expect(logged).not.toContain(MESSAGE.to);
  });

  it("does not send when delivery is disabled", async () => {
    const send = vi.fn(async () => ({ messageId: "msg_10" }));

    const result = await sendTransactionalEmail(MESSAGE, {
      EMAIL: { send },
      EMAIL_FROM: "security@mail.esiray.app",
      EMAIL_DELIVERY_DISABLED: "true",
    });

    expect(result).toEqual({ status: "unavailable", reason: "delivery-disabled" });
    expect(send).not.toHaveBeenCalled();
  });
});
