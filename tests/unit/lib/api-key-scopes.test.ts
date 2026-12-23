import { describe, expect, it } from "vitest";
import {
  API_KEY_SCOPE_DESCRIPTIONS,
  API_KEY_SCOPES,
  DEFAULT_API_KEY_SCOPES,
  normalizeApiKeyScopes,
  unknownScopeMessage,
} from "@/lib/api-key-scopes";

describe("API key scopes", () => {
  it("describes every supported scope with its exact permission text", () => {
    expect(API_KEY_SCOPE_DESCRIPTIONS).toEqual({
      send: "Send email immediately through POST /api/v1/send",
      "ai:draft": "Generate AI drafts through POST /api/v1/ai/drafts",
      "schedules:read": "List and retrieve scheduled emails",
      "schedules:write": "Create and cancel scheduled emails",
    });
    expect(Object.keys(API_KEY_SCOPE_DESCRIPTIONS).sort()).toEqual([...API_KEY_SCOPES].sort());
  });

  it("keeps send as the default scope for existing key behavior", () => {
    expect(DEFAULT_API_KEY_SCOPES).toEqual(["send"]);
    expect(normalizeApiKeyScopes(undefined)).toEqual({
      scopes: ["send"],
      unknownScopes: [],
    });
    expect(normalizeApiKeyScopes([])).toEqual({
      scopes: ["send"],
      unknownScopes: [],
    });
  });

  it("accepts the AI and schedule scopes", () => {
    expect(API_KEY_SCOPES).toEqual(["send", "ai:draft", "schedules:read", "schedules:write"]);
    expect(
      normalizeApiKeyScopes(["send", "ai:draft", "schedules:read", "schedules:write"]),
    ).toEqual({
      scopes: ["send", "ai:draft", "schedules:read", "schedules:write"],
      unknownScopes: [],
    });
  });

  it("trims and deduplicates supported scopes", () => {
    expect(normalizeApiKeyScopes([" ai:draft ", "ai:draft", "schedules:write"])).toEqual({
      scopes: ["ai:draft", "schedules:write"],
      unknownScopes: [],
    });
  });

  it("ignores empty and whitespace-only scopes", () => {
    expect(normalizeApiKeyScopes([" send ", "", "   "])).toEqual({
      scopes: ["send"],
      unknownScopes: [],
    });
    expect(normalizeApiKeyScopes(["", "   "])).toEqual({
      scopes: ["send"],
      unknownScopes: [],
    });
  });

  it("rejects unsupported scopes without silently granting them", () => {
    const result = normalizeApiKeyScopes(["send", "read_logs"]);

    expect(result.scopes).toEqual([]);
    expect(result.unknownScopes).toEqual(["read_logs"]);
    expect(unknownScopeMessage(result.unknownScopes)).toContain(
      "Supported scopes: send, ai:draft, schedules:read, schedules:write",
    );
  });

  it("uses singular and plural wording for unsupported scopes", () => {
    expect(unknownScopeMessage(["read_logs"])).toBe(
      "Unsupported API key scope: read_logs. Supported scopes: send, ai:draft, schedules:read, schedules:write.",
    );
    expect(unknownScopeMessage(["read_logs", "write_logs"])).toBe(
      "Unsupported API key scopes: read_logs, write_logs. Supported scopes: send, ai:draft, schedules:read, schedules:write.",
    );
  });
});
