import { describe, it, expect } from "vitest";

import {
  canProviderModelAcceptImages,
  describeAttachmentBlock,
  isAttachmentAllowedForProvider,
  parseAttachmentProviderAllowlist,
  partitionAttachmentsForProvider,
  serializeAttachmentProviderAllowlist,
} from "@/lib/attachments/policy";
import type { AiImageAttachment } from "@/lib/attachments/types";
import { fakeStripeSecretKey } from "../../../helpers/fake-keys";

const VISION_BUILTIN = "@cf/meta/llama-3.2-11b-vision-instruct";
const TEXT_BUILTIN = "@cf/meta/llama-3.1-8b-instruct-fp8-fast";

function attachment(allowedProviders: string[], id = "att_001"): AiImageAttachment {
  return {
    id,
    mimeType: "image/png",
    byteSize: 1024,
    base64: "AAAA",
    allowedProviders,
  };
}

describe("parseAttachmentProviderAllowlist", () => {
  it("reads a valid allowlist", () => {
    expect(parseAttachmentProviderAllowlist('["openai","google-gemini"]')).toEqual([
      "openai",
      "google-gemini",
    ]);
  });

  it("drops unknown providers and non-string entries", () => {
    expect(
      parseAttachmentProviderAllowlist(`["openai","${fakeStripeSecretKey("unknown")}",42,null]`),
    ).toEqual(["openai"]);
  });

  it("removes duplicates while preserving order", () => {
    expect(parseAttachmentProviderAllowlist('["openai","anthropic","openai"]')).toEqual([
      "openai",
      "anthropic",
    ]);
  });

  it("returns an empty list for malformed JSON", () => {
    expect(parseAttachmentProviderAllowlist("not json")).toEqual([]);
  });

  it("returns an empty list for a non-array payload", () => {
    expect(parseAttachmentProviderAllowlist('{"openai":true}')).toEqual([]);
  });

  it("returns an empty list for a missing value", () => {
    expect(parseAttachmentProviderAllowlist(null)).toEqual([]);
  });
});

describe("serializeAttachmentProviderAllowlist", () => {
  it("writes a JSON array of known providers", () => {
    expect(serializeAttachmentProviderAllowlist(["openai", "builtin"])).toBe(
      '["openai","builtin"]',
    );
  });

  it("removes duplicates and unknown providers", () => {
    expect(serializeAttachmentProviderAllowlist(["openai", "openai", "unknown"])).toBe(
      '["openai"]',
    );
  });
});

describe("isAttachmentAllowedForProvider", () => {
  it("allows a provider that is listed", () => {
    expect(isAttachmentAllowedForProvider(["openai"], "openai")).toBe(true);
  });

  it("blocks a provider that is not listed", () => {
    expect(isAttachmentAllowedForProvider(["openai"], "anthropic")).toBe(false);
  });
});

describe("canProviderModelAcceptImages", () => {
  it("reports image support from the catalog", () => {
    expect(canProviderModelAcceptImages("builtin", VISION_BUILTIN)).toBe(true);
    expect(canProviderModelAcceptImages("builtin", TEXT_BUILTIN)).toBe(false);
  });

  it("reports no image support for an unknown model", () => {
    expect(canProviderModelAcceptImages("openai", "not-a-model")).toBe(false);
  });
});

describe("partitionAttachmentsForProvider", () => {
  it("allows files the provider is authorized for", () => {
    const file = attachment(["openai"]);

    const partition = partitionAttachmentsForProvider([file], "openai", "gpt-6-luna");

    expect(partition.allowed).toEqual([file]);
    expect(partition.blocked).toEqual([]);
  });

  it("blocks files the provider is not authorized for", () => {
    const file = attachment(["openai"]);

    const partition = partitionAttachmentsForProvider([file], "anthropic", "claude-haiku-5-5");

    expect(partition.allowed).toEqual([]);
    expect(partition.blocked).toEqual([file]);
  });

  it("blocks every file for a text-only model", () => {
    const file = attachment(["builtin"]);

    const partition = partitionAttachmentsForProvider([file], "builtin", TEXT_BUILTIN);

    expect(partition.allowed).toEqual([]);
    expect(partition.blocked).toEqual([file]);
  });
});

describe("describeAttachmentBlock", () => {
  it("explains that the model cannot read images", () => {
    expect(describeAttachmentBlock(attachment(["builtin"]), "builtin", TEXT_BUILTIN)).toBe(
      "The selected model does not accept images",
    );
  });

  it("explains that the file is not shared with the provider", () => {
    expect(describeAttachmentBlock(attachment(["openai"]), "anthropic", "claude-haiku-5-5")).toBe(
      "This file is not shared with that provider",
    );
  });

  it("falls back to a generic message for an allowed file", () => {
    expect(describeAttachmentBlock(attachment(["openai"]), "openai", "gpt-6-luna")).toBe(
      "The file cannot be sent",
    );
  });
});
