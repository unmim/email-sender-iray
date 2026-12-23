import { isGoogleSignInConfigured } from "@/lib/auth-providers";
import { SignupForm } from "./SignupForm";

export default function SignupPage() {
  return <SignupForm googleSignInAvailable={isGoogleSignInConfigured()} />;
}
