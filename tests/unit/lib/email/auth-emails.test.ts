import { describe, it, expect, vi, beforeEach } from "vitest";

const { sendMock } = vi.hoisted(() => ({ sendMock: vi.fn() }));

vi.mock("@/lib/email/delivery", () => ({ sendTransactionalEmail: sendMock }));

import {
  buildPasswordChangedEmail,
  buildPasswordResetEmail,
  buildVerificationEmail,
  deliverPasswordChangedEmail,
  deliverPasswordResetEmail,
  deliverVerificationEmail,
} from "@/lib/email/auth-emails";

const VERIFY_URL =
  "https://esiray.test/api/auth/verify-email?token=verify-token&callbackURL=%2Fdashboard";
const RESET_URL =
  "https://esiray.test/api/auth/reset-password/reset-token?callbackURL=%2Freset-password";

describe("auth email templates", () => {
  it("builds a verification email that carries the confirmation link", () => {
    const email = buildVerificationEmail(VERIFY_URL);

    expect(email.subject).toBe("Verify your ESIray email address");
    expect(email.text).toContain(VERIFY_URL);
    expect(email.html).toContain(
      "https://esiray.test/api/auth/verify-email?token=verify-token&amp;callbackURL=%2Fdashboard",
    );
    expect(email.html).toContain("Verify email address");
  });

  it("builds a password reset email that carries the reset link", () => {
    const email = buildPasswordResetEmail(RESET_URL);

    expect(email.subject).toBe("Reset your ESIray password");
    expect(email.text).toContain(RESET_URL);
    expect(email.text).toContain("If you did not request a password reset");
    expect(email.html).toContain("Reset password");
  });

  it("builds a password-changed notification without any link", () => {
    const email = buildPasswordChangedEmail();

    expect(email.subject).toBe("Your ESIray password was changed");
    expect(email.text).toContain("If you did not, reset your password immediately");
    expect(email.text).not.toContain("http");
    expect(email.html).not.toContain("href");
  });
});

describe("auth email delivery", () => {
  beforeEach(() => {
    sendMock.mockReset();
    sendMock.mockResolvedValue({ status: "sent", providerMessageId: "msg_1" });
  });

  it("delivers the verification email to the account address", async () => {
    const result = await deliverVerificationEmail("new-user@esiray.test", VERIFY_URL);

    expect(sendMock).toHaveBeenCalledWith({
      to: "new-user@esiray.test",
      ...buildVerificationEmail(VERIFY_URL),
    });
    expect(result).toEqual({ status: "sent", providerMessageId: "msg_1" });
  });

  it("delivers the password reset email to the account address", async () => {
    await deliverPasswordResetEmail("member@esiray.test", RESET_URL);

    expect(sendMock).toHaveBeenCalledWith({
      to: "member@esiray.test",
      ...buildPasswordResetEmail(RESET_URL),
    });
  });

  it("delivers the password-changed notice to the account address", async () => {
    await deliverPasswordChangedEmail("member@esiray.test");

    expect(sendMock).toHaveBeenCalledWith({
      to: "member@esiray.test",
      ...buildPasswordChangedEmail(),
    });
  });
});
