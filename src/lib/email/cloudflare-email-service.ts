import type { EmailDeliveryResult, EmailSendBinding, TransactionalEmail } from "./types";

const MAX_SUBJECT_LENGTH = 998;
const EMAIL_PATTERN = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;

export interface CloudflareEmailSender {
  binding: EmailSendBinding;
  sender: string;
  replyTo: string | null;
}

function invalidMessage(message: TransactionalEmail): string | null {
  if (!EMAIL_PATTERN.test(message.to.trim())) return "invalid-recipient";
  if (!message.subject.trim()) return "missing-subject";
  if (message.subject.length > MAX_SUBJECT_LENGTH) return "subject-too-long";
  if (!message.text.trim() && !message.html.trim()) return "missing-body";
  return null;
}

function errorCode(error: unknown): string {
  if (error && typeof error === "object" && "code" in error) {
    const code = (error as { code?: unknown }).code;
    if (typeof code === "string" && code.length > 0) return code;
  }
  return "unknown-delivery-error";
}

export async function sendViaCloudflareEmailService(
  transport: CloudflareEmailSender,
  message: TransactionalEmail,
): Promise<EmailDeliveryResult> {
  const invalid = invalidMessage(message);
  if (invalid) return { status: "failed", code: invalid };

  try {
    const response = await transport.binding.send({
      to: message.to.trim(),
      from: transport.sender,
      subject: message.subject,
      text: message.text,
      html: message.html,
      ...(transport.replyTo ? { replyTo: transport.replyTo } : {}),
    });

    return {
      status: "sent",
      providerMessageId: typeof response?.messageId === "string" ? response.messageId : null,
    };
  } catch (error) {
    return { status: "failed", code: errorCode(error) };
  }
}
