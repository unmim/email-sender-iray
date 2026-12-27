import { env as workersEnv } from "cloudflare:workers";
import { isTruthyEnvFlag, readServerEnv } from "@/lib/server-env";
import type {
  EmailConfig,
  EmailDeliveryCapability,
  EmailSendBinding,
  EmailUnavailableReason,
} from "./types";

const EMAIL_PATTERN = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;
const WORKERS_DEV_DOMAIN = ".workers.dev";

const BINDING_NOT_CONFIGURED_ISSUE =
  "The EMAIL send_email binding is not configured on this Worker, so transactional email cannot be sent.";
const DELIVERY_DISABLED_ISSUE = "Email delivery is disabled by EMAIL_DELIVERY_DISABLED.";

export interface EmailEnvSource {
  EMAIL?: EmailSendBinding;
  EMAIL_FROM?: string;
  EMAIL_REPLY_TO?: string;
  EMAIL_DELIVERY_DISABLED?: string;
}

function readValue(
  source: EmailEnvSource | undefined,
  name: keyof EmailEnvSource,
): string | undefined {
  const explicit = source?.[name];
  if (typeof explicit === "string" && explicit.length > 0) return explicit;
  return readServerEnv(name);
}

function readBinding(source?: EmailEnvSource): EmailSendBinding | null {
  const candidate = source?.EMAIL ?? (workersEnv as unknown as EmailEnvSource).EMAIL;
  if (!candidate || typeof candidate.send !== "function") return null;
  return candidate;
}

function normalizeAddress(value: string | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

function validateSender(sender: string | null): string[] {
  if (!sender) {
    return ["EMAIL_FROM is not set, so verification and password-reset emails cannot be sent."];
  }

  if (!EMAIL_PATTERN.test(sender)) {
    return ["EMAIL_FROM is not a valid email address."];
  }

  if (sender.toLowerCase().endsWith(WORKERS_DEV_DOMAIN)) {
    return [
      "EMAIL_FROM uses a workers.dev address, but Cloudflare Email Service only sends from an onboarded domain.",
    ];
  }

  return [];
}

/**
 * Reads the transactional-email configuration and derives the delivery
 * capability from it.
 *
 * The reason precedence is setup-first: a missing binding or an invalid
 * sender is reported even when the operator kill switch is on, because the
 * setup problem is the one the operator has to fix. The kill switch only
 * wins when the environment is otherwise ready to deliver.
 */
export function readEmailConfig(source?: EmailEnvSource): EmailConfig {
  const binding = readBinding(source);
  const sender = normalizeAddress(readValue(source, "EMAIL_FROM"));
  const replyTo = normalizeAddress(readValue(source, "EMAIL_REPLY_TO"));
  const disabled = isTruthyEnvFlag(readValue(source, "EMAIL_DELIVERY_DISABLED"));
  const senderIssues = validateSender(sender);

  const issues = [...senderIssues];
  let reason: EmailUnavailableReason | null = null;

  if (!binding) {
    reason = "binding-not-configured";
    issues.unshift(BINDING_NOT_CONFIGURED_ISSUE);
  } else if (senderIssues.length > 0) {
    reason = "sender-not-configured";
  } else if (disabled) {
    reason = "delivery-disabled";
    issues.unshift(DELIVERY_DISABLED_ISSUE);
  }

  if (disabled && reason !== "delivery-disabled") {
    issues.push(DELIVERY_DISABLED_ISSUE);
  }

  const configured = binding !== null && sender !== null && senderIssues.length === 0;

  const capability: EmailDeliveryCapability = {
    configured,
    enabled: configured && reason === null,
    provider: configured ? "cloudflare-email-service" : null,
    sender,
    reason,
    issues,
  };

  return { binding, sender, replyTo, capability };
}

/**
 * The delivery capability for the ambient Worker environment.
 *
 * This is the only entry point UI copy, email verification, password reset
 * and invitation mail use to decide whether a message can be delivered.
 */
export function getEmailDeliveryCapability(source?: EmailEnvSource): EmailDeliveryCapability {
  return readEmailConfig(source).capability;
}
