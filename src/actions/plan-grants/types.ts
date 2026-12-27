export interface PlanGrantView {
  id: string;
  organizationId: string;
  organizationName: string;
  planId: string;
  planSlug: string;
  planName: string;
  reason: string | null;
  startsAt: string;
  endsAt: string | null;
  revokedAt: string | null;
  createdAt: string;
}

export interface RevokedPlanGrantView {
  id: string;
  organizationId: string;
  planId: string;
  revokedAt: string | null;
}
