const INVITE_TOKEN_PATTERN = /^[0-9a-f]{64}$/;

export function isValidInviteTokenFormat(token: string): boolean {
  return INVITE_TOKEN_PATTERN.test(token);
}
