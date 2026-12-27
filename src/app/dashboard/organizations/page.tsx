import { getEmailDeliveryCapability } from "@/lib/email/config";
import { OrganizationsClient } from "./OrganizationsClient";

export default function OrganizationsPage() {
  const capability = getEmailDeliveryCapability();

  return <OrganizationsClient emailDeliveryAvailable={capability.enabled} />;
}
