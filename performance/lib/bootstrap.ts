import { PerfServerError } from "./server.ts";

export interface AdminCredentials {
  email: string;
  password: string;
}

async function postJson(url: string, body: Record<string, string>): Promise<Response> {
  return fetch(url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      origin: new URL(url).origin,
      referer: `${new URL(url).origin}/login`,
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(10000),
  });
}

export async function ensureAdminUser(baseURL: string, admin: AdminCredentials): Promise<void> {
  const signIn = await postJson(`${baseURL}/api/auth/sign-in/email`, {
    email: admin.email,
    password: admin.password,
  }).catch((error: unknown) => {
    throw new PerfServerError(
      `admin availability check failed: ${error instanceof Error ? error.message : String(error)}`,
    );
  });
  if (signIn.ok) return;
  if (signIn.status !== 401) {
    throw new PerfServerError(
      `admin sign-in returned HTTP ${String(signIn.status)} before scenario F`,
    );
  }

  const signUp = await postJson(`${baseURL}/api/auth/sign-up/email`, {
    email: admin.email,
    password: admin.password,
    name: "Perf Admin",
  }).catch((error: unknown) => {
    throw new PerfServerError(
      `admin bootstrap failed: ${error instanceof Error ? error.message : String(error)}`,
    );
  });
  if (signUp.ok) {
    console.log(
      "[perf] bootstrapped admin account for scenario F (app seed unavailable in this state)",
    );
    return;
  }
  throw new PerfServerError(
    `admin bootstrap failed: sign-in returned 401 (account exists with a different password?) and sign-up returned HTTP ${String(signUp.status)}`,
  );
}
