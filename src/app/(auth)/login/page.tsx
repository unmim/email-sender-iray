import { getEmailDeliveryCapability } from "@/lib/email/config";
import { isGoogleSignInConfigured } from "@/lib/auth-providers";
import { LoginForm } from "./LoginForm";

export default function LoginPage() {
  const capability = getEmailDeliveryCapability();

  return (
    <LoginForm
      passwordResetAvailable={capability.enabled}
      passwordResetReason={capability.reason}
      googleSignInAvailable={isGoogleSignInConfigured()}
    />
  );
}
