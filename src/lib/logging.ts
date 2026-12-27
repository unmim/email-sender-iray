type LogLevel = "info" | "warn" | "error";

export type LogFields = Record<string, string | number | boolean | null | undefined>;

interface SerializedError {
  name: string;
  message: string;
  code?: string | number;
  status?: number;
}

const MAX_MESSAGE_LENGTH = 300;
const TRUNCATED_SUFFIX = "…[truncated]";

const SENSITIVE_TEXT_PATTERNS: ReadonlyArray<readonly [RegExp, string]> = [
  [/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]+/gi, "$1 [redacted]"],
  [/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{4,}\b/g, "[redacted-jwt]"],
  [/\b(?:sk|pk|rk|whsec|pdl|re|sg|key)[_-][A-Za-z0-9_-]{8,}\b/gi, "[redacted-key]"],
  [/\b[0-9a-fA-F]{32,}\b/g, "[redacted-hex]"],
  [/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "[redacted-email]"],
  [
    /\b(password|passwd|secret|token|api[_-]?key|authorization|cookie|signature)\s*[:=]\s*("[^"]*"|'[^']*'|[^\s,;]+)/gi,
    "$1=[redacted]",
  ],
  [/([?&])(token|key|secret|signature|sig|password|code|auth)=[^&\s]+/gi, "$1$2=[redacted]"],
  [/\/\/[^/\s:@]+:[^/\s@]+@/g, "//[redacted]@"],
];

export function redactSensitiveText(value: string): string {
  let redacted = value;
  for (const [pattern, replacement] of SENSITIVE_TEXT_PATTERNS) {
    redacted = redacted.replace(pattern, replacement);
  }
  return redacted.length > MAX_MESSAGE_LENGTH
    ? `${redacted.slice(0, MAX_MESSAGE_LENGTH)}${TRUNCATED_SUFFIX}`
    : redacted;
}

function serializeThrown(error: unknown): SerializedError | string {
  if (error instanceof Error) {
    const serialized: SerializedError = {
      name: redactSensitiveText(error.name || "Error"),
      message: redactSensitiveText(error.message || ""),
    };

    const code = (error as Error & { code?: unknown }).code;
    if (typeof code === "string" || typeof code === "number") {
      serialized.code = typeof code === "string" ? redactSensitiveText(code) : code;
    }

    const status = (error as Error & { status?: unknown }).status;
    if (typeof status === "number" && Number.isFinite(status)) {
      serialized.status = status;
    }

    return serialized;
  }

  if (typeof error === "string") {
    return { name: "Error", message: redactSensitiveText(error) };
  }

  return { name: "NonError", message: "Non-error value was thrown" };
}

function sanitizeFieldValue(
  value: string | number | boolean | null,
): string | number | boolean | null {
  return typeof value === "string" ? redactSensitiveText(value) : value;
}

function writeStructuredLog(
  level: LogLevel,
  event: string,
  fields: LogFields,
  error?: unknown,
): void {
  const record: Record<string, unknown> = {
    level,
    event,
    timestamp: new Date().toISOString(),
  };

  for (const [key, value] of Object.entries(fields)) {
    if (value === undefined) continue;
    record[key] = sanitizeFieldValue(value);
  }

  if (error !== undefined) {
    record.error = serializeThrown(error);
  }

  const line = JSON.stringify(record);
  if (level === "error") {
    console.error(line);
  } else if (level === "warn") {
    console.warn(line);
  } else {
    console.log(line);
  }
}

export function logError(event: string, error: unknown, fields: LogFields = {}): void {
  writeStructuredLog("error", event, fields, error);
}

export function logWarn(event: string, fields: LogFields = {}): void {
  writeStructuredLog("warn", event, fields);
}

export function logInfo(event: string, fields: LogFields = {}): void {
  writeStructuredLog("info", event, fields);
}

export function safeErrorMessage(error: unknown): string {
  const serialized = serializeThrown(error);
  return typeof serialized === "string" ? serialized : serialized.message;
}
