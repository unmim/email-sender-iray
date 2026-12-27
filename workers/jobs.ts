import { createD1Db } from "../src/lib/db/d1-client";
import { initEncryption } from "../src/lib/encryption";
import { purgeExpiredMessages } from "../src/lib/billing/retention-purge";
import { reconcilePendingMessages } from "../src/lib/reconciliation/resolve";
import { sweepStaleMessages } from "../src/lib/reconciliation/sweep";
import { processScheduledMessages } from "../src/lib/scheduled-messages";
import {
  DiscardMessageError,
  RetryDeliveryLater,
  handleDeliveryMessage,
  handleFanoutMessage,
} from "../src/lib/webhooks/queue-consumer";
import { logError, logInfo, logWarn } from "../src/lib/logging";

export interface JobsQueueProducer {
  send(message: unknown): Promise<void>;
}

export interface JobsQueueMessage {
  readonly body: unknown;
  readonly attempts: number;
  ack(): void;
  retry(options?: { delaySeconds?: number }): void;
}

export interface JobsQueueBatch {
  readonly queue: string;
  readonly messages: JobsQueueMessage[];
}

export interface JobsEnv {
  DB: Parameters<typeof createD1Db>[0];
  WEBHOOK_DELIVERY: JobsQueueProducer;
  MASTER_ENCRYPTION_KEY?: string;
}

export interface JobsScheduledEvent {
  readonly cron: string;
}

const FANOUT_QUEUE_SUFFIX = "webhook-events";
const DELIVERY_QUEUE_SUFFIX = "webhook-delivery";
const MONTHLY_RETENTION_CRON = "0 3 1 * *";
const STALE_STATE_SWEEP_CRON = "30 4 * * *";
const SCHEDULED_MESSAGES_CRON = "* * * * *";

export async function handleQueue(batch: JobsQueueBatch, env: JobsEnv): Promise<void> {
  initEncryption(env);
  const db = createD1Db(env.DB);

  for (const message of batch.messages) {
    if (batch.queue.endsWith(FANOUT_QUEUE_SUFFIX)) {
      try {
        await handleFanoutMessage(db, env.WEBHOOK_DELIVERY, message.body);
        message.ack();
      } catch (error) {
        if (error instanceof DiscardMessageError) {
          logWarn("jobs.fanout_discarded", { queue: batch.queue, reason: error.message });
          message.ack();
        } else {
          logError("jobs.fanout_failed", error, { queue: batch.queue });
          message.retry();
        }
      }
      continue;
    }

    if (batch.queue.endsWith(DELIVERY_QUEUE_SUFFIX)) {
      const attempts = typeof message.attempts === "number" ? message.attempts : 1;
      try {
        await handleDeliveryMessage(db, message.body, attempts);
        message.ack();
      } catch (error) {
        if (error instanceof DiscardMessageError) {
          logWarn("jobs.delivery_discarded", { queue: batch.queue, reason: error.message });
          message.ack();
        } else if (error instanceof RetryDeliveryLater) {
          message.retry({ delaySeconds: error.delaySeconds });
        } else {
          logError("jobs.delivery_failed", error, { queue: batch.queue });
          message.retry();
        }
      }
      continue;
    }

    logWarn("jobs.unknown_queue", { queue: batch.queue });
    message.ack();
  }
}

export async function handleScheduled(cron: string, env: JobsEnv): Promise<string> {
  if (cron === SCHEDULED_MESSAGES_CRON) {
    initEncryption(env);
    const result = await processScheduledMessages();
    return [
      `scheduled_processed:${result.processed}`,
      `scheduled_failed:${result.failed}`,
      `scheduled_pending_reconciliation:${result.pendingReconciliation}`,
      `recurring_processed:${result.recurringProcessed}`,
      `recurring_failed:${result.recurringFailed}`,
      `recurring_pending_reconciliation:${result.recurringPendingReconciliation}`,
      `ai_pending_approval:${result.aiPendingApproval}`,
    ].join(",");
  }

  if (cron === STALE_STATE_SWEEP_CRON) {
    initEncryption(env);
    const db = createD1Db(env.DB);
    const stale = await sweepStaleMessages(db);
    const reconciliation = await reconcilePendingMessages(db);
    return [
      `stale_pending_reconciliation:${stale.stalePendingReconciliation.length}`,
      `stuck_sending:${stale.stuckSending.length}`,
      `reconciliation_examined:${reconciliation.examined}`,
      `reissued:${reconciliation.reissued}`,
      `probe_resolved:${reconciliation.probeResolved}`,
      `probe_awaiting:${reconciliation.probeAwaitingResolution}`,
      `reissue_failed:${reconciliation.reissueFailed}`,
      `left_for_operator:${reconciliation.leftForOperator}`,
      `errored:${reconciliation.errored}`,
    ].join(",");
  }

  if (cron !== MONTHLY_RETENTION_CRON) return "skipped";
  initEncryption(env);
  const db = createD1Db(env.DB);
  const purge = await purgeExpiredMessages(db);
  return `purged:${purge.messagesDeleted},purged_deliveries:${purge.deliveriesDeleted}`;
}

const jobsWorker = {
  async queue(batch: JobsQueueBatch, env: JobsEnv): Promise<void> {
    await handleQueue(batch, env);
  },
  async scheduled(event: JobsScheduledEvent, env: JobsEnv): Promise<void> {
    try {
      const summary = await handleScheduled(event.cron, env);
      logInfo("jobs.scheduled_completed", { cron: event.cron, summary });
    } catch (error) {
      logError("jobs.scheduled_failed", error, { cron: event.cron });
      throw error;
    }
  },
};

export default jobsWorker;
