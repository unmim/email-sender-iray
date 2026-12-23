import { AuthorizationError } from "@/domain/errors";
import { verifyOrganizationMembership } from "@/lib/services/auth";
import { ActionError } from "./errors";

export async function verifyOrgMembershipOrNotFound(
  organizationId: string,
  resource: string,
): Promise<Awaited<ReturnType<typeof verifyOrganizationMembership>>> {
  try {
    return await verifyOrganizationMembership(organizationId);
  } catch (error) {
    if (error instanceof AuthorizationError) {
      throw new ActionError(`${resource} not found`, "NOT_FOUND", 404);
    }
    throw error;
  }
}
