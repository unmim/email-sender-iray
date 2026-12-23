import Link from "next/link";
import { Alert } from "@/components/ui";

/**
 * Shown on organization-scoped pages when the signed-in user belongs to no
 * organization yet. Every resource on those pages is owned by an organization,
 * so the page cannot do anything useful until one exists.
 */
export function NoOrganizationNotice() {
  return (
    <Alert variant="warning" title="No organization yet">
      Providers, API keys, sending domains, and plans all belong to an organization.{" "}
      <Link href="/dashboard/organizations" className="font-medium underline">
        Create or join an organization
      </Link>{" "}
      to continue.
    </Alert>
  );
}
