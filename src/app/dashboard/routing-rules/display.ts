export interface Organization extends Record<string, unknown> {
  id: string;
  name: string;
  slug: string;
  role: string;
}

export interface RoutingRule extends Record<string, unknown> {
  id: string;
  name: string;
  matchType: string;
  matchValue: string | null;
  priority: number;
  providerOrder: string[];
  isActive: boolean;
  organizationId: string;
}

export interface ProviderConnection extends Record<string, unknown> {
  id: string;
  displayName: string;
  providerId: string;
  isEnabled: boolean;
  priority: number;
}

export const MATCH_TYPES = ["all", "domain", "tag"] as const;
