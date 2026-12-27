export function isOrgAdmin(role: string | null | undefined): boolean {
  return role === "owner" || role === "admin";
}

export function isOrgOwner(role: string | null | undefined): boolean {
  return role === "owner";
}

export const ADMIN_ONLY_HINT = "Requires organization owner or admin role";
