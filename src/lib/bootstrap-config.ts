export interface BootstrapEnv {
  ADMIN_EMAIL?: string;
  ADMIN_PASSWORD?: string;
  ADMIN_NAME?: string;
  ALLOW_SEED?: string;
  ALLOW_DEPLOYED_BOOTSTRAP?: string;
  NEXT_PUBLIC_APP_URL?: string;
  BETTER_AUTH_URL?: string;
}

export interface AdminBootstrapConfig {
  email: string;
  password: string;
  name: string;
}

export interface AdminBootstrapResolution {
  admin: AdminBootstrapConfig | null;
  refusalReason?: string;
}

export const MIN_BOOTSTRAP_PASSWORD_LENGTH = 16;

const KNOWN_DEFAULT_PASSWORDS = new Set([
  "admin123",
  "admin1234",
  "admin",
  "changeme",
  "changeme-strong-password",
  "letmein",
  "password",
  "password123",
  "test-admin-password",
  "s3cret-pass",
]);

const LOCAL_HOSTNAMES = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

interface HostnameResolution {
  hostname: string | null;
  invalid: boolean;
}

function resolveHostname(env: BootstrapEnv): HostnameResolution {
  const candidates = [env.BETTER_AUTH_URL, env.NEXT_PUBLIC_APP_URL];
  let invalid = false;
  for (const candidate of candidates) {
    if (!candidate) continue;
    try {
      return { hostname: new URL(candidate).hostname.toLowerCase(), invalid: false };
    } catch {
      invalid = true;
    }
  }
  return { hostname: null, invalid };
}

export function isDeployedBootstrapEnvironment(env: BootstrapEnv): boolean {
  const { hostname, invalid } = resolveHostname(env);
  if (hostname !== null) {
    if (LOCAL_HOSTNAMES.has(hostname) || hostname.endsWith(".localhost")) return false;
    if (hostname.startsWith("127.")) return false;
    return true;
  }
  if (invalid) return true;
  return typeof process !== "undefined" && process.env?.NODE_ENV === "production";
}

export function validateBootstrapPassword(password: string, email?: string): string | null {
  if (password.length === 0) return "ADMIN_PASSWORD is empty";
  if (password.length < MIN_BOOTSTRAP_PASSWORD_LENGTH) {
    return `ADMIN_PASSWORD must be at least ${MIN_BOOTSTRAP_PASSWORD_LENGTH} characters`;
  }

  const normalized = password.trim().toLowerCase();
  if (KNOWN_DEFAULT_PASSWORDS.has(normalized)) {
    return "ADMIN_PASSWORD is a known default placeholder";
  }

  if (new Set(password).size < 4) {
    return "ADMIN_PASSWORD does not have enough unique characters";
  }

  if (email) {
    const localPart = email.split("@")[0]?.trim().toLowerCase();
    if (localPart && localPart.length >= 4 && password.toLowerCase() === localPart) {
      return "ADMIN_PASSWORD must not equal the admin email local part";
    }
  }

  return null;
}

export function resolveAdminBootstrap(env: BootstrapEnv): AdminBootstrapResolution {
  const email = env.ADMIN_EMAIL?.trim();
  const password = env.ADMIN_PASSWORD ?? "";
  if (!email || !password || env.ALLOW_SEED !== "true") {
    return { admin: null };
  }

  const deployed = isDeployedBootstrapEnvironment(env);
  if (deployed) {
    if (env.ALLOW_DEPLOYED_BOOTSTRAP !== "true") {
      return {
        admin: null,
        refusalReason:
          "deployed admin bootstrap requires the documented one-time ALLOW_DEPLOYED_BOOTSTRAP=true procedure",
      };
    }
    if (email.toLowerCase() === "admin@example.com") {
      return {
        admin: null,
        refusalReason: "deployed admin bootstrap cannot use the template ADMIN_EMAIL",
      };
    }
  }

  const passwordProblem = validateBootstrapPassword(password, email);
  if (passwordProblem) {
    return { admin: null, refusalReason: passwordProblem };
  }

  return {
    admin: {
      email,
      password,
      name: env.ADMIN_NAME || "Admin",
    },
  };
}
