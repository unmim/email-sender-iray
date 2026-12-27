import { AuthPanel } from "@/components/auth/AuthPanel";
import { ResetPasswordForm } from "./ResetPasswordForm";

interface ResetPasswordPageProps {
  searchParams: Promise<{ token?: string | string[] }>;
}

export default async function ResetPasswordPage({ searchParams }: ResetPasswordPageProps) {
  const params = await searchParams;
  const token = typeof params.token === "string" ? params.token : "";

  return (
    <AuthPanel title="Choose a new password" subtitle="Set a new password for your ESIray account.">
      <ResetPasswordForm token={token} />
    </AuthPanel>
  );
}
