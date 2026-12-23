export interface Organization extends Record<string, unknown> {
  id: string;
  name: string;
  slug: string;
  role: string;
}

export interface EmailProvider extends Record<string, unknown> {
  id: string;
  providerId: string;
  displayName: string;
  priority: number;
  isEnabled: boolean;
  organizationId: string;
  dailyLimit: number | null;
  monthlyLimit: number | null;
  costOverrideMicros: string | null;
  createdAt: string;
}

export interface ProviderQuotaUsage {
  dayUsed: number;
  monthUsed: number;
}
