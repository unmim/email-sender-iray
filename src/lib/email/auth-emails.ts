import { sendTransactionalEmail } from "./delivery";
import { escapeHtml, wrapActionEmailHtml } from "./html";
import type { EmailDeliveryResult, TransactionalEmail } from "./types";

type EmailBody = Omit<TransactionalEmail, "to">;

export function buildVerificationEmail(url: string): EmailBody {
  return {
    subject: "Verify your ESIray email address",
    text: [
      "Confirm your email address to finish setting up your ESIray account.",
      "",
      url,
      "",
      "If you were not expecting this email, you can ignore it.",
    ].join("\n"),
    html: wrapActionEmailHtml(
      url,
      "Confirm your email address to finish setting up your ESIray account.",
      "Verify email address",
    ),
  };
}

export function buildPasswordResetEmail(url: string): EmailBody {
  return {
    subject: "Reset your ESIray password",
    text: [
      "Use the link below to choose a new password for your ESIray account.",
      "",
      url,
      "",
      "If you did not request a password reset, you can ignore this email; your password will not change.",
    ].join("\n"),
    html: wrapActionEmailHtml(
      url,
      "Use the button below to choose a new password for your ESIray account.",
      "Reset password",
    ),
  };
}

export function buildPasswordChangedEmail(): EmailBody {
  return {
    subject: "Your ESIray password was changed",
    text: [
      "The password for your ESIray account was just changed.",
      "",
      "If you made this change, no further action is needed. If you did not, reset your password immediately and contact the operator.",
    ].join("\n"),
    html: [
      '<div style="font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;line-height:1.5">',
      "<p>The password for your ESIray account was just changed.</p>",
      '<p style="color:#6b7280;font-size:13px">If you made this change, no further action is needed. If you did not, reset your password immediately and contact the operator.</p>',
      "</div>",
    ].join(""),
  };
}

export function deliverVerificationEmail(to: string, url: string): Promise<EmailDeliveryResult> {
  return sendTransactionalEmail({ to, ...buildVerificationEmail(url) });
}

export function deliverPasswordResetEmail(to: string, url: string): Promise<EmailDeliveryResult> {
  return sendTransactionalEmail({ to, ...buildPasswordResetEmail(url) });
}

export function deliverPasswordChangedEmail(to: string): Promise<EmailDeliveryResult> {
  return sendTransactionalEmail({ to, ...buildPasswordChangedEmail() });
}
