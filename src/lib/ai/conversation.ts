/**
 * Provider-independent conversation normalization.
 *
 * Everything that reaches an adapter goes through this module, so history
 * ordering, size bounds, and the system/user separation are decided once —
 * not per provider. History is in-memory only: ESIray does not persist AI
 * conversations.
 */

import {
  AI_MAX_HISTORY_CHARS,
  AI_MAX_HISTORY_MESSAGE_CHARS,
  AI_MAX_HISTORY_MESSAGES,
} from "./config";
import type { AiChatMessage } from "./types";

export type AiHistoryRole = "user" | "assistant";

export interface AiConversationTurn {
  role: AiHistoryRole;
  content: string;
}

export interface AiConversationInput {
  systemPrompt: string;
  history?: readonly AiConversationTurn[];
  userPrompt: string;
}

export function truncateAiText(value: string, maxChars: number): string {
  if (maxChars <= 0) return "";
  return value.length > maxChars ? `${value.slice(0, maxChars)}…` : value;
}

function normalizeContent(value: string, maxChars: number): string {
  return truncateAiText(value.replace(/\r\n/g, "\n").trim(), maxChars);
}

/**
 * Keeps only the most recent turns that fit both bounds, preserving order.
 * An oversized turn is truncated; older turns are dropped entirely so the
 * transcript always starts with a complete turn.
 */
export function normalizeAiHistory(
  history: readonly AiConversationTurn[] | undefined,
): AiChatMessage[] {
  if (!history || history.length === 0) return [];

  const kept: AiChatMessage[] = [];
  let usedChars = 0;

  for (let index = history.length - 1; index >= 0; index -= 1) {
    if (kept.length >= AI_MAX_HISTORY_MESSAGES) break;
    const turn = history[index];
    if (!turn) continue;
    if (turn.role !== "user" && turn.role !== "assistant") continue;
    const content = normalizeContent(String(turn.content ?? ""), AI_MAX_HISTORY_MESSAGE_CHARS);
    if (!content) continue;
    if (usedChars + content.length > AI_MAX_HISTORY_CHARS) break;
    usedChars += content.length;
    kept.push({ role: turn.role, content });
  }

  return kept.reverse();
}

export function normalizeAiConversation(input: AiConversationInput): AiChatMessage[] {
  const messages: AiChatMessage[] = [];
  const system = normalizeContent(input.systemPrompt, AI_MAX_HISTORY_CHARS);
  if (system) messages.push({ role: "system", content: system });
  messages.push(...normalizeAiHistory(input.history));
  const user = normalizeContent(input.userPrompt, AI_MAX_HISTORY_CHARS);
  if (!user) {
    throw new Error("An AI request needs a non-empty user prompt");
  }
  messages.push({ role: "user", content: user });
  return messages;
}

export function buildAiMessages(systemPrompt: string, userPrompt: string): AiChatMessage[] {
  return normalizeAiConversation({ systemPrompt, userPrompt });
}
