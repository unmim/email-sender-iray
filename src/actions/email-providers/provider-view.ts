import type { EmailProvider } from "@/lib/db/schema";

export type PublicEmailProvider = Omit<
  EmailProvider,
  "encryptedCredentials" | "encryptedWebhookSecret" | "encryptionKeyVersion" | "costPerEmailMicros"
>;

export function toPublicEmailProvider(row: EmailProvider): PublicEmailProvider {
  return {
    id: row.id,
    organizationId: row.organizationId,
    providerId: row.providerId,
    displayName: row.displayName,
    isEnabled: row.isEnabled,
    priority: row.priority,
    costOverrideMicros: row.costOverrideMicros,
    dailyLimit: row.dailyLimit,
    monthlyLimit: row.monthlyLimit,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}
