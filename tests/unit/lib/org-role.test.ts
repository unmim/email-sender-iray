import { describe, it, expect } from "vitest";
import { ADMIN_ONLY_HINT, isOrgAdmin, isOrgOwner } from "@/lib/org-role";

describe("isOrgAdmin", () => {
  it("accepts owners and admins", () => {
    expect(isOrgAdmin("owner")).toBe(true);
    expect(isOrgAdmin("admin")).toBe(true);
  });

  it("rejects members, unknown roles, and missing roles", () => {
    expect(isOrgAdmin("member")).toBe(false);
    expect(isOrgAdmin("superadmin")).toBe(false);
    expect(isOrgAdmin("")).toBe(false);
    expect(isOrgAdmin(null)).toBe(false);
    expect(isOrgAdmin(undefined)).toBe(false);
  });
});

describe("isOrgOwner", () => {
  it("accepts only owners", () => {
    expect(isOrgOwner("owner")).toBe(true);
  });

  it("rejects admins, members, and missing roles", () => {
    expect(isOrgOwner("admin")).toBe(false);
    expect(isOrgOwner("member")).toBe(false);
    expect(isOrgOwner(null)).toBe(false);
    expect(isOrgOwner(undefined)).toBe(false);
  });
});

describe("ADMIN_ONLY_HINT", () => {
  it("names both accepted administrator roles", () => {
    expect(ADMIN_ONLY_HINT).toBe("Requires organization owner or admin role");
  });
});
