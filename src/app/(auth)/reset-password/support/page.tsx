import { AuthPanel } from "@/components/auth/AuthPanel";
import { SupportResetPasswordForm } from "./SupportResetPasswordForm";

interface SupportResetPasswordPageProps {
  searchParams: Promise<{ token?: string | string[] }>;
}

export default async function SupportResetPasswordPage({
  searchParams,
}: SupportResetPasswordPageProps) {
  const params = await searchParams;
  const token = typeof params.token === "string" ? params.token : "";

  return (
    <AuthPanel title="Set a new password" subtitle="Choose a new password for your ESIray account.">
      <SupportResetPasswordForm token={token} />
    </AuthPanel>
  );
}
