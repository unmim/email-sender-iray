import { describe, it, expect } from "vitest";

import {
  AI_MAX_HISTORY_CHARS,
  AI_MAX_HISTORY_MESSAGES,
  AI_MAX_HISTORY_MESSAGE_CHARS,
} from "@/lib/ai/config";
import { normalizeAiConversation, normalizeAiHistory } from "@/lib/ai/conversation";

describe("normalizeAiHistory", () => {
  it("returns an empty transcript when no history is supplied", () => {
    expect(normalizeAiHistory(undefined)).toEqual([]);
    expect(normalizeAiHistory([])).toEqual([]);
  });

  it("preserves the original chronological order", () => {
    const messages = normalizeAiHistory([
      { role: "user", content: "first" },
      { role: "assistant", content: "second" },
      { role: "user", content: "third" },
    ]);

    expect(messages).toEqual([
      { role: "user", content: "first" },
      { role: "assistant", content: "second" },
      { role: "user", content: "third" },
    ]);
  });

  it("keeps only the most recent turns when the message cap is exceeded", () => {
    const history = Array.from({ length: AI_MAX_HISTORY_MESSAGES + 4 }, (_, index) => ({
      role: index % 2 === 0 ? ("user" as const) : ("assistant" as const),
      content: `turn-${index}`,
    }));

    const messages = normalizeAiHistory(history);

    expect(messages).toHaveLength(AI_MAX_HISTORY_MESSAGES);
    expect(messages[0]?.content).toBe("turn-4");
    expect(messages.at(-1)?.content).toBe(`turn-${AI_MAX_HISTORY_MESSAGES + 3}`);
  });

  it("truncates an oversized turn instead of dropping it", () => {
    const messages = normalizeAiHistory([
      { role: "user", content: "x".repeat(AI_MAX_HISTORY_MESSAGE_CHARS + 500) },
    ]);

    expect(messages).toHaveLength(1);
    expect(messages[0]?.content).toHaveLength(AI_MAX_HISTORY_MESSAGE_CHARS + 1);
    expect(messages[0]?.content.endsWith("…")).toBe(true);
  });

  it("stops adding turns once the combined character budget is reached", () => {
    const chunk = "y".repeat(AI_MAX_HISTORY_MESSAGE_CHARS);
    const messages = normalizeAiHistory([
      { role: "user", content: chunk },
      { role: "assistant", content: chunk },
      { role: "user", content: chunk },
      { role: "assistant", content: chunk },
    ]);

    const totalChars = messages.reduce((sum, message) => sum + message.content.length, 0);
    expect(totalChars).toBeLessThanOrEqual(AI_MAX_HISTORY_CHARS + 1);
    expect(messages.at(-1)?.role).toBe("assistant");
  });

  it("drops unsupported roles and blank turns", () => {
    const messages = normalizeAiHistory([
      { role: "system" as unknown as "user", content: "not allowed here" },
      { role: "user", content: "   " },
      { role: "user", content: "kept" },
    ]);

    expect(messages).toEqual([{ role: "user", content: "kept" }]);
  });

  it("normalizes CRLF line endings", () => {
    const messages = normalizeAiHistory([{ role: "user", content: "line1\r\nline2" }]);

    expect(messages[0]?.content).toBe("line1\nline2");
  });
});

describe("normalizeAiConversation", () => {
  it("builds a system, history, and user transcript in order", () => {
    const messages = normalizeAiConversation({
      systemPrompt: "  system rules  ",
      history: [
        { role: "user", content: "previous ask" },
        { role: "assistant", content: "previous answer" },
      ],
      userPrompt: "new ask",
    });

    expect(messages).toEqual([
      { role: "system", content: "system rules" },
      { role: "user", content: "previous ask" },
      { role: "assistant", content: "previous answer" },
      { role: "user", content: "new ask" },
    ]);
  });

  it("omits an empty system prompt", () => {
    const messages = normalizeAiConversation({ systemPrompt: "   ", userPrompt: "ask" });

    expect(messages).toEqual([{ role: "user", content: "ask" }]);
  });

  it("rejects a request without a user prompt", () => {
    expect(() => normalizeAiConversation({ systemPrompt: "system", userPrompt: "   " })).toThrow(
      /non-empty user prompt/,
    );
  });
});
