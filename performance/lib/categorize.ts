import type { RequestCategory } from "./types.ts";
import { WORKER_CATEGORIES } from "./types.ts";

const ASSET_EXTENSIONS =
  /\.(css|js|mjs|cjs|map|json|woff2?|ttf|otf|eot|png|svg|ico|jpg|jpeg|gif|webp|avif|mp4|webm|txt|xml)$/i;

const ASSET_PATH_PREFIXES = ["/_next/static/", "/_vinext/"];

export interface NormalizedUrl {
  origin: string;
  path: string;
  queryNames: string[];
}

export function normalizeUrl(rawUrl: string, baseOrigin: string): NormalizedUrl | null {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return null;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return null;
  }
  const queryNames = [...parsed.searchParams.keys()].sort();
  const path =
    parsed.origin === baseOrigin ? parsed.pathname : `${parsed.origin}${parsed.pathname}`;
  return { origin: parsed.origin, path, queryNames };
}

export function isAssetPath(path: string): boolean {
  if (path === "/favicon.ico" || path === "/openapi.yaml") return true;
  if (ASSET_PATH_PREFIXES.some((prefix) => path.startsWith(prefix))) return true;
  const withoutQuery = path.split("?")[0] ?? path;
  return ASSET_EXTENSIONS.test(withoutQuery);
}

export function categorizeRequest(
  normalized: NormalizedUrl,
  baseOrigin: string,
  method: string,
  resourceType: string,
): RequestCategory {
  if (normalized.origin !== baseOrigin) return "external";
  const { path, queryNames } = normalized;
  if (isAssetPath(path)) return "asset";
  if (path.startsWith("/api/auth/")) return "auth-api";
  if (path.startsWith("/api/")) return "api";
  if (method === "POST") return "action";
  if (resourceType === "document") return "document";
  if (queryNames.includes("_rsc")) return "rsc";
  return "fetch";
}

export function requestKey(method: string, normalized: NormalizedUrl): string {
  const query = normalized.queryNames.length > 0 ? `?${normalized.queryNames.join("&")}` : "";
  return `${method} ${normalized.path}${query}`;
}

export function isWorkerCategory(category: RequestCategory): boolean {
  return WORKER_CATEGORIES.includes(category);
}
