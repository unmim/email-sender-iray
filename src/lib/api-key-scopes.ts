export const API_KEY_SCOPES = ["send", "ai:draft", "schedules:read", "schedules:write"] as const;

export type ApiKeyScope = (typeof API_KEY_SCOPES)[number];

export const DEFAULT_API_KEY_SCOPES: ApiKeyScope[] = ["send"];

export const API_KEY_SCOPE_DESCRIPTIONS: Record<ApiKeyScope, string> = {
  send: "Send email immediately through POST /api/v1/send",
  "ai:draft": "Generate AI drafts through POST /api/v1/ai/drafts",
  "schedules:read": "List and retrieve scheduled emails",
  "schedules:write": "Create and cancel scheduled emails",
};

export interface NormalizedApiKeyScopes {
  scopes: string[];
  unknownScopes: string[];
}

export function normalizeApiKeyScopes(scopes: string[] | undefined): NormalizedApiKeyScopes {
  const cleaned = (scopes ?? []).map((scope) => scope.trim()).filter((scope) => scope.length > 0);
  const unique = [...new Set(cleaned)];

  if (unique.length === 0) {
    return { scopes: [...DEFAULT_API_KEY_SCOPES], unknownScopes: [] };
  }

  const unknownScopes = unique.filter((scope) => !API_KEY_SCOPES.includes(scope as ApiKeyScope));

  return { scopes: unknownScopes.length > 0 ? [] : unique, unknownScopes };
}

export function unknownScopeMessage(unknownScopes: string[]): string {
  const label = unknownScopes.length > 1 ? "scopes" : "scope";
  return `Unsupported API key ${label}: ${unknownScopes.join(", ")}. Supported scopes: ${API_KEY_SCOPES.join(", ")}.`;
}
