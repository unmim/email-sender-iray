import { getEmailDeliveryCapability } from "./config";
import { sendTransactionalEmail } from "./delivery";
import { wrapActionEmailHtml } from "./html";
import type { EmailDeliveryResult, TransactionalEmail } from "./types";

type EmailBody = Omit<TransactionalEmail, "to">;

export interface OrganizationInviteEmailContent {
  url: string;
  organizationName: string;
  inviterName: string;
  role: string;
}

function roleLabel(role: string): string {
  return role === "admin" ? "an admin" : "a member";
}

export function buildOrganizationInviteEmail(content: OrganizationInviteEmailContent): EmailBody {
  const intro = `${content.inviterName} invited you to join ${content.organizationName} on ESIray as ${roleLabel(content.role)}.`;

  return {
    subject: `Join ${content.organizationName} on ESIray`,
    text: [
      intro,
      "",
      "Accept the invitation:",
      content.url,
      "",
      "The invitation expires in 7 days and can be used once.",
      "",
      "If you were not expecting this invitation, you can ignore this email.",
    ].join("\n"),
    html: wrapActionEmailHtml(content.url, intro, "Accept invitation"),
  };
}

/**
 * Sends an organization invitation.
 *
 * The delivery capability is read first: while transactional email is off the
 * invitation is never attempted, so no message is claimed and no delivery is
 * logged as attempted. The invitation itself remains valid — the caller
 * surfaces the copyable link as the fallback.
 */
export function deliverOrganizationInviteEmail(
  to: string,
  content: OrganizationInviteEmailContent,
): Promise<EmailDeliveryResult> {
  const capability = getEmailDeliveryCapability();

  if (!capability.enabled) {
    return Promise.resolve({
      status: "unavailable",
      reason: capability.reason ?? "binding-not-configured",
    });
  }

  return sendTransactionalEmail({ to, ...buildOrganizationInviteEmail(content) });
}
