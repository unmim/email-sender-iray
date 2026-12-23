/**
 * Central configuration for AI-assisted composition.
 *
 * Provider and model identifiers live in `./catalog.ts`; this module only
 * holds request-level limits, transport endpoints, and the failover bounds.
 */

/** Upper bound of generated output the model is allowed to produce. */
export const AI_MAX_OUTPUT_TOKENS = 1024;

/** Maximum rendered profile context (all selected fields combined). */
export const AI_MAX_CONTEXT_CHARS = 4000;

/** Maximum per-field profile context size actually sent to a provider. */
export const AI_MAX_CONTEXT_FIELD_CHARS = 800;

/** Maximum free-text instruction the user may attach to a request. */
export const AI_MAX_USER_INSTRUCTION_CHARS = 2000;

/** Maximum subject / body size accepted back from any provider. */
export const AI_MAX_SUBJECT_CHARS = 500;
export const AI_MAX_BODY_CHARS = 20000;

/** Bounded request timeout per provider attempt. */
export const AI_GENERATION_TIMEOUT_MS = 30_000;

/**
 * Failover bounds. Failover is disabled unless the organization explicitly
 * configures fallback targets; when configured, a logical generation may use
 * at most `AI_MAX_ATTEMPTS` provider calls (primary included).
 */
export const AI_MAX_ATTEMPTS = 3;
export const AI_MAX_FALLBACK_TARGETS = AI_MAX_ATTEMPTS - 1;
export const AI_BACKOFF_BASE_MS = 250;
export const AI_BACKOFF_MAX_MS = 2000;

/** A provider `Retry-After` above this is surfaced instead of waited out. */
export const AI_MAX_RETRY_AFTER_WAIT_SECONDS = 5;

/** A logical generation never starts a new attempt after this budget. */
export const AI_TOTAL_GENERATION_BUDGET_MS = 75_000;

/**
 * Conversation-context bounds. History is provider-independent and is never
 * persisted; it exists so a future iterative flow can send a bounded, ordered
 * transcript without changing any adapter.
 */
export const AI_MAX_HISTORY_MESSAGES = 8;
export const AI_MAX_HISTORY_MESSAGE_CHARS = 2000;
export const AI_MAX_HISTORY_CHARS = 6000;

/**
 * Operator-funded safety: global cap on built-in provider requests per UTC
 * day across all organizations. Exceeding it temporarily disables the
 * built-in provider while manual composition and personal-key usage remain
 * fully functional.
 */
export const AI_GLOBAL_DAILY_REQUEST_LIMIT = 200;

/**
 * Operator-funded safety: global cap on **image-bearing** built-in requests
 * per UTC day. Image tokens are far more expensive than text tokens, so the
 * multimodal path gets its own, smaller allowance on top of the general cap.
 */
export const AI_GLOBAL_DAILY_IMAGE_REQUEST_LIMIT = 50;

/** Minimum spacing between AI generations per organization (abuse damping). */
export const AI_MIN_INTERVAL_SECONDS = 5;

/** Transport endpoints and protocol constants (verified 2026-11-13). */
export const AI_GOOGLE_GEMINI_BASE_URL = "https://generativelanguage.googleapis.com/v1beta";
export const AI_OPENAI_BASE_URL = "https://api.openai.com/v1";
export const AI_ANTHROPIC_BASE_URL = "https://api.anthropic.com/v1";
export const AI_ANTHROPIC_VERSION = "2026-10-21";

/**
 * Emergency kill switch for the built-in provider only. Set
 * `AI_BUILTIN_KILLSWITCH=1` as a Cloudflare encrypted/plain var (or
 * `.env.local` value) to reject new built-in AI requests. Personal-key
 * providers and manual composition are unaffected.
 */
export const AI_BUILTIN_KILLSWITCH_ENV_VAR = "AI_BUILTIN_KILLSWITCH";
