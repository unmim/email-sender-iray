import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

import {
  CURRENT_ORGANIZATION_COOKIE,
  rememberCurrentOrganization,
  selectCurrentOrganization,
} from "@/lib/current-organization";

interface Organization {
  id: string;
  name: string;
}

const ORGANIZATIONS: Organization[] = [
  { id: "org_a", name: "Acme" },
  { id: "org_b", name: "Beta" },
];

describe("rememberCurrentOrganization", () => {
  beforeEach(() => {
    vi.stubGlobal("document", { cookie: "" });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("writes the organization id into the preference cookie", () => {
    rememberCurrentOrganization("org_b");

    expect(document.cookie).toContain("esiray_current_organization=org_b");
    expect(document.cookie).toContain(`${CURRENT_ORGANIZATION_COOKIE}=org_b`);
    expect(document.cookie).toContain("path=/");
    expect(document.cookie).toContain("max-age=31536000");
    expect(document.cookie).toContain("samesite=lax");
  });

  it("encodes the organization id", () => {
    rememberCurrentOrganization("org id/with?chars");

    expect(document.cookie).toContain(
      `${CURRENT_ORGANIZATION_COOKIE}=${encodeURIComponent("org id/with?chars")}`,
    );
  });

  it("ignores an empty organization id", () => {
    rememberCurrentOrganization("");

    expect(document.cookie).toBe("");
  });

  it("does nothing when document is unavailable", () => {
    vi.stubGlobal("document", undefined);

    expect(() => rememberCurrentOrganization("org_b")).not.toThrow();
  });
});

describe("selectCurrentOrganization", () => {
  beforeEach(() => {
    vi.stubGlobal("document", { cookie: "" });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("returns the selected organization and remembers it", () => {
    const selected = selectCurrentOrganization(ORGANIZATIONS, "org_b");

    expect(selected).toEqual({ id: "org_b", name: "Beta" });
    expect(document.cookie).toContain(`${CURRENT_ORGANIZATION_COOKIE}=org_b`);
  });

  it("returns null and remembers nothing for an unknown organization", () => {
    const selected = selectCurrentOrganization(ORGANIZATIONS, "org_unknown");

    expect(selected).toBeNull();
    expect(document.cookie).toBe("");
  });
});
