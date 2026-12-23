import { describe, it, expect } from "vitest";

import {
  inspectAiModelTargets,
  parseAiModelTargets,
  parseAllowedProfileIds,
} from "@/lib/ai/settings";
import { AI_MAX_FALLBACK_TARGETS } from "@/lib/ai/config";

describe("parseAllowedProfileIds", () => {
  it("returns an empty list for missing or malformed values", () => {
    expect(parseAllowedProfileIds(null)).toEqual([]);
    expect(parseAllowedProfileIds(undefined)).toEqual([]);
    expect(parseAllowedProfileIds("not-json")).toEqual([]);
    expect(parseAllowedProfileIds(JSON.stringify({ id: "rp_1" }))).toEqual([]);
  });

  it("keeps only string entries", () => {
    expect(parseAllowedProfileIds(JSON.stringify(["rp_1", 42, null, "rp_2"]))).toEqual([
      "rp_1",
      "rp_2",
    ]);
  });
});

describe("inspectAiModelTargets", () => {
  it("returns no targets for missing or malformed values", () => {
    expect(inspectAiModelTargets(null)).toEqual({ targets: [], invalid: [] });
    expect(inspectAiModelTargets("not-json")).toEqual({ targets: [], invalid: [] });
    expect(inspectAiModelTargets(JSON.stringify("nope"))).toEqual({ targets: [], invalid: [] });
  });

  it("keeps supported targets in the stored order", () => {
    const result = inspectAiModelTargets(
      JSON.stringify([
        { provider: "openai", model: "gpt-6-luna" },
        { provider: "anthropic", model: "claude-haiku-5-5" },
      ]),
    );

    expect(result.targets).toEqual([
      { provider: "openai", model: "gpt-6-luna" },
      { provider: "anthropic", model: "claude-haiku-5-5" },
    ]);
    expect(result.invalid).toEqual([]);
  });

  it("reports unsupported providers and models instead of dropping them silently", () => {
    const result = inspectAiModelTargets(
      JSON.stringify([
        { provider: "openai", model: "gpt-2" },
        { provider: "deepseek", model: "deepseek-chat" },
        { provider: "openai", model: "gpt-6-luna" },
      ]),
    );

    expect(result.targets).toEqual([{ provider: "openai", model: "gpt-6-luna" }]);
    expect(result.invalid).toEqual(["openai/gpt-2", "deepseek/deepseek-chat"]);
  });

  it("ignores malformed entries and duplicates", () => {
    const result = inspectAiModelTargets(
      JSON.stringify([
        null,
        "not-an-object",
        { provider: "openai" },
        { provider: "openai", model: "gpt-6-luna" },
        { provider: "openai", model: "gpt-6-luna" },
      ]),
    );

    expect(result.targets).toEqual([{ provider: "openai", model: "gpt-6-luna" }]);
    expect(result.invalid).toEqual([]);
  });

  it("caps the chain at the configured fallback limit", () => {
    const entries = [
      { provider: "openai", model: "gpt-6-luna" },
      { provider: "openai", model: "gpt-6.1-terra" },
      { provider: "anthropic", model: "claude-haiku-5-5" },
      { provider: "google-gemini", model: "gemini-3.5-flash-lite" },
    ];

    const result = inspectAiModelTargets(JSON.stringify(entries));

    expect(result.targets).toHaveLength(AI_MAX_FALLBACK_TARGETS);
    expect(result.targets[0]).toEqual({ provider: "openai", model: "gpt-6-luna" });
  });
});

describe("parseAiModelTargets", () => {
  it("returns only the supported targets", () => {
    expect(
      parseAiModelTargets(
        JSON.stringify([
          { provider: "openai", model: "gpt-2" },
          { provider: "openai", model: "gpt-6-luna" },
        ]),
      ),
    ).toEqual([{ provider: "openai", model: "gpt-6-luna" }]);
  });
});
