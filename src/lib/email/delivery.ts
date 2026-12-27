import { readEmailConfig, type EmailEnvSource } from "./config";
import { sendViaCloudflareEmailService } from "./cloudflare-email-service";
import type { EmailDeliveryResult, TransactionalEmail } from "./types";

function logUnavailable(reason: string): void {
  console.warn(`[email] transactional email not sent: ${reason}`);
}

function logFailed(code: string): void {
  console.warn(`[email] transactional email delivery failed: ${code}`);
}

export async function sendTransactionalEmail(
  message: TransactionalEmail,
  source?: EmailEnvSource,
): Promise<EmailDeliveryResult> {
  const config = readEmailConfig(source);

  if (!config.capability.enabled || !config.binding || !config.sender) {
    const reason = config.capability.reason ?? "binding-not-configured";
    logUnavailable(reason);
    return { status: "unavailable", reason };
  }

  const result = await sendViaCloudflareEmailService(
    { binding: config.binding, sender: config.sender, replyTo: config.replyTo },
    message,
  );

  if (result.status === "failed") logFailed(result.code);
  return result;
}
