import {
  getAuthenticatedSession,
  verifyOrganizationMembership,
  requireAdmin,
} from "@/lib/services/auth";

export { getAuthenticatedSession, verifyOrganizationMembership, requireAdmin };

export const getSession = getAuthenticatedSession;
export const verifyOrgMembership = verifyOrganizationMembership;
