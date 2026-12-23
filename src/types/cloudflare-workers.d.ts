declare module "cloudflare:workers" {
  interface QueueProducerBinding {
    send(message: unknown): Promise<void>;
  }

  interface AiBinding {
    run(model: string, input: Record<string, unknown>): Promise<unknown>;
  }

  interface AttachmentObject {
    arrayBuffer(): Promise<ArrayBuffer>;
  }

  interface AttachmentBucket {
    put(key: string, value: Uint8Array): Promise<unknown>;
    get(key: string): Promise<AttachmentObject | null>;
    delete(key: string): Promise<void>;
  }

  interface EmailAddress {
    email: string;
    name?: string;
  }

  interface EmailSendRequest {
    to: string | EmailAddress | (string | EmailAddress)[];
    from: string | EmailAddress;
    subject: string;
    html?: string;
    text?: string;
    replyTo?: string | EmailAddress;
  }

  interface EmailSendResponse {
    messageId?: string;
  }

  interface EmailSendError extends Error {
    code?: string;
  }

  interface EmailBinding {
    send(message: EmailSendRequest): Promise<EmailSendResponse>;
  }

  interface Env {
    DB: D1Database;
    WEBHOOK_EVENTS: QueueProducerBinding;
    WEBHOOK_DELIVERY: QueueProducerBinding;
    AI?: AiBinding;
    ATTACHMENTS?: AttachmentBucket;
    BETTER_AUTH_SECRET: string;
    BETTER_AUTH_URL?: string;
    ADMIN_EMAIL?: string;
    ADMIN_PASSWORD?: string;
    ADMIN_NAME?: string;
    ALLOW_SEED?: string;
    NEXT_PUBLIC_APP_URL?: string;
    MASTER_ENCRYPTION_KEY: string;
    PADDLE_API_KEY?: string;
    PADDLE_WEBHOOK_SECRET?: string;
    PADDLE_ENVIRONMENT?: string;
    PADDLE_PRICE_ID_STARTER?: string;
    PADDLE_PRICE_ID_PRO?: string;
    PADDLE_PRICE_ID_ENTERPRISE?: string;
    EMAIL?: EmailBinding;
    EMAIL_FROM?: string;
    EMAIL_REPLY_TO?: string;
    EMAIL_DELIVERY_DISABLED?: string;
    GOOGLE_CLIENT_ID?: string;
    GOOGLE_CLIENT_SECRET?: string;
  }

  const env: Env;
  export { env };
}
