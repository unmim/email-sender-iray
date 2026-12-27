function decodeFormComponent(value: string): string {
  const withSpaces = value.replace(/\+/g, " ");
  try {
    return decodeURIComponent(withSpaces);
  } catch {
    return withSpaces;
  }
}

/**
 * Parses an `application/x-www-form-urlencoded` body into decoded
 * name/value pairs, preserving the order they appear in.
 *
 * Mandrill signs the *decoded* form parameters, so the body must be parsed
 * (percent decoding, `+` as space) before the signature is recomputed.
 */
export function parseFormBody(rawBody: string): Array<[string, string]> {
  const entries: Array<[string, string]> = [];

  for (const pair of rawBody.split("&")) {
    if (!pair) continue;
    const separator = pair.indexOf("=");
    const rawKey = separator === -1 ? pair : pair.slice(0, separator);
    const rawValue = separator === -1 ? "" : pair.slice(separator + 1);
    entries.push([decodeFormComponent(rawKey), decodeFormComponent(rawValue)]);
  }

  return entries;
}
