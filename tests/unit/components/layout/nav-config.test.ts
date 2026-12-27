import { describe, it, expect } from "vitest";
import {
  getActiveNavHref,
  getDashboardTitle,
  navItems,
  navSections,
} from "../../../../src/components/layout/nav-config";

describe("nav-config", () => {
  it("groups navigation into the documented sections", () => {
    expect(navSections.map((section) => section.label)).toEqual([
      "Overview",
      "Send",
      "AI Studio",
      "Automate",
      "API & Providers",
      "Settings",
    ]);
  });

  it("exposes the API docs under API & Providers without a new route", () => {
    const apiSection = navSections.find((section) => section.label === "API & Providers");
    const apiDocs = apiSection?.items.find((item) => item.label === "API Docs");
    expect(apiDocs?.href).toBe("/docs");
    expect(apiDocs?.external).toBe(true);
  });

  it("labels the message log as Delivery History", () => {
    expect(navItems.find((item) => item.href === "/dashboard/email-messages")?.label).toBe(
      "Delivery History",
    );
  });

  it("keeps AI and automation entry points contextual anchors", () => {
    const contextual = navItems.filter((item) => item.contextual);
    expect(contextual.map((item) => item.label)).toEqual([
      "AI Drafts",
      "AI Settings",
      "Automation Runs",
    ]);
    expect(contextual.every((item) => item.href.includes("#"))).toBe(true);
  });

  it("matches only the exact dashboard path for Overview", () => {
    expect(getActiveNavHref("/dashboard")).toBe("/dashboard");
    expect(getActiveNavHref("/dashboard/")).toBe("/dashboard");
    expect(getActiveNavHref("/dashboard/organizations")).toBe("/dashboard/organizations");
  });

  it("uses the deepest matching route", () => {
    expect(getActiveNavHref("/dashboard/email-messages/compose")).toBe(
      "/dashboard/email-messages/compose",
    );
    expect(getActiveNavHref("/dashboard/email-messages")).toBe("/dashboard/email-messages");
  });

  it("ignores contextual anchors when resolving the active route", () => {
    expect(getActiveNavHref("/dashboard/schedules")).toBe("/dashboard/schedules");
    expect(getActiveNavHref("/dashboard/settings")).toBe("/dashboard/settings");
  });

  it("resolves dashboard header titles", () => {
    expect(getDashboardTitle("/dashboard")).toBe("Overview");
    expect(getDashboardTitle("/dashboard/email-messages")).toBe("Delivery History");
    expect(getDashboardTitle("/dashboard/email-messages/compose")).toBe("Compose");
    expect(getDashboardTitle("/dashboard/schedules")).toBe("Schedules");
    expect(getDashboardTitle("/dashboard/admin/plan-grants")).toBe("Manual Plan Grants");
    expect(getDashboardTitle("/dashboard/unknown")).toBe("Dashboard");
  });
});
