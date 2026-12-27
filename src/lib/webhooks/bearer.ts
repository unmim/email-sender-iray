function timingSafeEqualStrings(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export function verifyBearerToken(headers: Headers, secret: string): boolean {
  const authHeader = headers.get("authorization");
  if (!authHeader || !secret) return false;

  const match = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
  if (!match || match[1] === undefined) return false;

  return timingSafeEqualStrings(match[1].trim(), secret);
}
