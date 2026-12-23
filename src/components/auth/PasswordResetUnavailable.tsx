import Link from "next/link";
import { Alert } from "@/components/ui";
import { SUPPORT_CONTACT_PATH, SUPPORT_EMAIL } from "@/lib/support-contact";
import type { EmailUnavailableReason } from "@/lib/email/types";

interface PasswordResetUnavailableProps {
  /** Why password reset by email is unavailable, or `null` when unknown. */
  reason: EmailUnavailableReason | null;
  /** Renders the message inline (no bordered panel) next to a form control. */
  compact?: boolean;
}

function headline(reason: EmailUnavailableReason | null): string {
  if (reason === "delivery-disabled") {
    return "Password reset by email is temporarily unavailable.";
  }
  return "Password reset by email is not available yet during the beta.";
}

function detail(reason: EmailUnavailableReason | null): string {
  if (reason === "delivery-disabled") {
    return "No message can be delivered right now, so no reset link can be sent. Please try again later, or contact support and we will help you recover your account.";
  }
  return "No message can be delivered right now, so no reset link can be sent. Contact support and we will help you recover your account.";
}

export function PasswordResetUnavailable({
  reason,
  compact = false,
}: PasswordResetUnavailableProps) {
  const content = (
    <>
      {headline(reason)} {detail(reason)} Contact{" "}
      <a href={`mailto:${SUPPORT_EMAIL}`} className="font-medium underline underline-offset-2">
        {SUPPORT_EMAIL}
      </a>{" "}
      or visit the{" "}
      <Link href={SUPPORT_CONTACT_PATH} className="font-medium underline underline-offset-2">
        contact page
      </Link>
      .
    </>
  );

  if (compact) {
    return <p className="text-xs leading-relaxed text-gray-500">{content}</p>;
  }

  return (
    <Alert variant="warning" title="Password reset by email is unavailable">
      {content}
    </Alert>
  );
}
