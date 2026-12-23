export type SecurityEnvironment = "development" | "staging" | "production";

export interface SecurityHeader {
  key: string;
  value: string;
}

export interface SecurityHeaderRule {
  source: string;
  headers: SecurityHeader[];
}

type HeaderEnvironment = Record<string, string | undefined>;

const DOCS_CDN = "https://cdn.jsdelivr.net";
const STRICT_APP_CSP_SOURCE = "/((?!docs(?:/|$)).*)";

const BASELINE_HEADERS: ReadonlyArray<SecurityHeader> = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  {
    key: "Permissions-Policy",
    value: "camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()",
  },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin-allow-popups" },
];

const PRODUCTION_HSTS = "max-age=31536000; includeSubDomains";

export function resolveSecurityEnvironment(env: HeaderEnvironment): SecurityEnvironment {
  const cloudflareEnv = env.CLOUDFLARE_ENV?.trim().toLowerCase();
  if (cloudflareEnv === "production") return "production";
  if (cloudflareEnv === "staging") return "staging";
  return "development";
}

export function buildAppCsp(environment: SecurityEnvironment): string {
  const isDevelopment = environment === "development";
  const scriptSrc = isDevelopment
    ? "'self' 'unsafe-inline' 'unsafe-eval'"
    : "'self' 'unsafe-inline'";
  const connectSrc = isDevelopment
    ? "'self' ws: wss: http://localhost:* http://127.0.0.1:* https://localhost:* https://127.0.0.1:*"
    : "'self'";

  const directives = [
    "default-src 'self'",
    `script-src ${scriptSrc}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https:",
    "font-src 'self' data:",
    `connect-src ${connectSrc}`,
    "frame-src 'self' blob: data:",
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    "manifest-src 'self'",
  ];

  if (!isDevelopment) {
    directives.push("upgrade-insecure-requests");
  }

  return directives.join("; ");
}

export function buildDocsCsp(environment: SecurityEnvironment): string {
  const isDevelopment = environment === "development";
  const scriptSrc = isDevelopment
    ? `'self' 'unsafe-inline' 'unsafe-eval' ${DOCS_CDN}`
    : `'self' 'unsafe-inline' ${DOCS_CDN}`;
  const connectSrc = isDevelopment
    ? `'self' ${DOCS_CDN} ws: wss: http://localhost:* http://127.0.0.1:*`
    : `'self' ${DOCS_CDN}`;

  return [
    "default-src 'self'",
    `script-src ${scriptSrc}`,
    `style-src 'self' 'unsafe-inline' ${DOCS_CDN}`,
    "img-src 'self' data: blob: https:",
    `font-src 'self' data: ${DOCS_CDN}`,
    `connect-src ${connectSrc}`,
    "frame-src 'self' blob: data:",
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; ");
}

export function buildSecurityHeaderRules(environment: SecurityEnvironment): SecurityHeaderRule[] {
  const baseline = BASELINE_HEADERS.map((header) => ({ ...header }));
  if (environment === "production") {
    baseline.push({ key: "Strict-Transport-Security", value: PRODUCTION_HSTS });
  }

  const appRule: SecurityHeaderRule = {
    source: STRICT_APP_CSP_SOURCE,
    headers: [
      ...baseline.map((header) => ({ ...header })),
      { key: "Content-Security-Policy", value: buildAppCsp(environment) },
    ],
  };

  const docsRule: SecurityHeaderRule = {
    source: "/docs",
    headers: [
      ...baseline.map((header) => ({ ...header })),
      { key: "Content-Security-Policy", value: buildDocsCsp(environment) },
    ],
  };

  return [appRule, docsRule];
}

export const STRICT_APP_CSP_PATH_SOURCE = STRICT_APP_CSP_SOURCE;
