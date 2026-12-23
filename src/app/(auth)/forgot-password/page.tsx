import Link from "next/link";
import { AuthPanel } from "@/components/auth/AuthPanel";
import { PasswordResetUnavailable } from "@/components/auth/PasswordResetUnavailable";
import { getEmailDeliveryCapability } from "@/lib/email/config";
import { ForgotPasswordForm } from "./ForgotPasswordForm";

export default function ForgotPasswordPage() {
  const capability = getEmailDeliveryCapability();

  if (!capability.enabled) {
    return (
      <AuthPanel
        title="Reset your password"
        subtitle="Enter the email address for your ESIray account."
      >
        <div className="space-y-4">
          <PasswordResetUnavailable reason={capability.reason} />
          <Link
            href="/login"
            className="block text-center text-sm font-medium text-[var(--color-accent)] hover:text-[var(--color-accent-dark)]"
          >
            Back to sign in
          </Link>
        </div>
      </AuthPanel>
    );
  }

  return (
    <AuthPanel
      title="Reset your password"
      subtitle="Enter the email address for your ESIray account."
    >
      <ForgotPasswordForm />
    </AuthPanel>
  );
}
