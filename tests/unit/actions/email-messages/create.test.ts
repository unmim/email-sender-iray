import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/db/db", () => ({
  getDb: vi.fn(),
}));

vi.mock("@/lib/services/auth", () => ({
  getAuthenticatedSession: vi.fn(),
  verifyOrganizationMembership: vi.fn(),
  requireAdmin: vi.fn(),
}));

import { getDb } from "@/lib/db/db";
import { verifyOrganizationMembership } from "@/lib/services/auth";
import { createEmailMessage } from "@/actions/email-messages/create";

const mockedGetDb = vi.mocked(getDb);
const mockedVerifyMembership = vi.mocked(verifyOrganizationMembership);

type Membership = Awaited<ReturnType<typeof verifyOrganizationMembership>>;

function membershipWithRole(role: string): Membership {
  return { role } as unknown as Membership;
}

const EXISTING_ROW = {
  id: "msg_existing",
  organizationId: "org_001",
  apiKeyId: null,
  idempotencyKey: "idem_1",
  fromAddress: "sender@esiray.test",
  replyToAddress: null,
  toAddresses: '["a@example.com"]',
  subject: "Existing",
  htmlBody: null,
  textBody: null,
  tag: null,
  status: "queued",
  scheduledAt: null,
  isTest: 0,
  finalProviderId: null,
  attemptCount: 0,
  totalCostMicros: "0",
  metadata: '{"campaign":"welcome"}',
  createdAt: "2026-09-20T04:00:00.000Z",
  completedAt: null,
};

const INSERTED_ROW = {
  ...EXISTING_ROW,
  id: "msg_new",
  idempotencyKey: null,
};

const BASE_INPUT = {
  organizationId: "org_001",
  fromAddress: "sender@esiray.test",
  toAddresses: ["a@example.com", "b@example.com"],
  subject: "Hello",
};

function mockCreateDb(options: {
  existing?: Record<string, unknown>[];
  inserted?: Record<string, unknown>[];
  apiKey?: Record<string, unknown>[];
}): { values: ReturnType<typeof vi.fn> } {
  const values = vi.fn().mockReturnThis();
  const returning = vi.fn().mockResolvedValue(options.inserted ?? []);
  const limit =
    options.apiKey === undefined
      ? vi.fn().mockResolvedValue(options.existing ?? [])
      : vi
          .fn()
          .mockResolvedValueOnce(options.apiKey)
          .mockResolvedValue(options.existing ?? []);
  mockedGetDb.mockReturnValue({
    select: vi.fn().mockReturnThis(),
    from: vi.fn().mockReturnThis(),
    where: vi.fn().mockReturnThis(),
    limit,
    insert: vi.fn().mockReturnThis(),
    values,
    returning,
  } as unknown as ReturnType<typeof getDb>);
  return { values };
}

describe("createEmailMessage", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockedVerifyMembership.mockResolvedValue(membershipWithRole("member"));
    mockCreateDb({ inserted: [INSERTED_ROW] });
  });

  it("inserts the message with JSON-encoded recipients and metadata, then parses them back", async () => {
    const { values } = mockCreateDb({
      inserted: [INSERTED_ROW],
      apiKey: [{ organizationId: "org_001" }],
    });

    const result = await createEmailMessage({
      ...BASE_INPUT,
      apiKeyId: "key_1",
      idempotencyKey: "idem_new",
      tag: "welcome",
      htmlBody: "<p>hi</p>",
      textBody: "hi",
      replyToAddress: "reply@esiray.test",
      metadata: { campaign: "welcome" },
    });

    expect(mockedVerifyMembership).toHaveBeenCalledWith("org_001");
    expect(values).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: "org_001",
        apiKeyId: "key_1",
        idempotencyKey: "idem_new",
        fromAddress: "sender@esiray.test",
        replyToAddress: "reply@esiray.test",
        toAddresses: '["a@example.com","b@example.com"]',
        subject: "Hello",
        htmlBody: "<p>hi</p>",
        textBody: "hi",
        tag: "welcome",
        metadata: '{"campaign":"welcome"}',
      }),
    );
    expect(result.toAddresses).toEqual(["a@example.com"]);
    expect(result.metadata).toEqual({ campaign: "welcome" });
    expect(result.id).toBe("msg_new");
  });

  it("defaults optional fields to null and metadata to an empty object", async () => {
    const { values } = mockCreateDb({ inserted: [INSERTED_ROW] });

    await createEmailMessage(BASE_INPUT);

    expect(values).toHaveBeenCalledWith(
      expect.objectContaining({
        apiKeyId: null,
        idempotencyKey: null,
        replyToAddress: null,
        htmlBody: null,
        textBody: null,
        tag: null,
        metadata: "{}",
      }),
    );
  });

  it("returns the existing message without inserting when the idempotency key already exists", async () => {
    const { values } = mockCreateDb({ existing: [EXISTING_ROW] });

    const result = await createEmailMessage({
      ...BASE_INPUT,
      idempotencyKey: "idem_1",
    });

    expect(values).not.toHaveBeenCalled();
    expect(result.id).toBe("msg_existing");
    expect(result.toAddresses).toEqual(["a@example.com"]);
    expect(result.metadata).toEqual({ campaign: "welcome" });
  });

  it("skips the idempotency lookup when no key is supplied", async () => {
    const { values } = mockCreateDb({
      existing: [EXISTING_ROW],
      inserted: [INSERTED_ROW],
    });

    await createEmailMessage(BASE_INPUT);

    expect(values).toHaveBeenCalledTimes(1);
  });

  it("throws 400 when required fields are missing", async () => {
    await expect(createEmailMessage({ ...BASE_INPUT, organizationId: "" })).rejects.toMatchObject({
      statusCode: 400,
      code: "VALIDATION_ERROR",
    });
    await expect(createEmailMessage({ ...BASE_INPUT, fromAddress: "" })).rejects.toMatchObject({
      statusCode: 400,
      code: "VALIDATION_ERROR",
    });
    await expect(createEmailMessage({ ...BASE_INPUT, toAddresses: [] })).rejects.toMatchObject({
      statusCode: 400,
      code: "VALIDATION_ERROR",
    });
    await expect(
      createEmailMessage({
        ...BASE_INPUT,
        toAddresses: undefined as unknown as string[],
      }),
    ).rejects.toMatchObject({ statusCode: 400, code: "VALIDATION_ERROR" });
    await expect(
      createEmailMessage({
        ...BASE_INPUT,
        toAddresses: "a@example.com" as unknown as string[],
      }),
    ).rejects.toMatchObject({ statusCode: 400, code: "VALIDATION_ERROR" });
    expect(mockedVerifyMembership).not.toHaveBeenCalled();
  });

  it("allows plain members to create messages", async () => {
    mockedVerifyMembership.mockResolvedValue(membershipWithRole("member"));

    const result = await createEmailMessage(BASE_INPUT);

    expect(result.id).toBe("msg_new");
  });

  it("throws 500 when the insert returns no row", async () => {
    mockCreateDb({ inserted: [] });

    await expect(createEmailMessage(BASE_INPUT)).rejects.toMatchObject({
      statusCode: 500,
      code: "INTERNAL_ERROR",
    });
  });

  it("propagates membership failures", async () => {
    mockedVerifyMembership.mockRejectedValue(new Error("Not a member of this organization"));

    await expect(createEmailMessage(BASE_INPUT)).rejects.toThrow(
      "Not a member of this organization",
    );
  });

  it("throws 404 when the API key does not exist", async () => {
    mockCreateDb({ inserted: [INSERTED_ROW], apiKey: [] });

    await expect(
      createEmailMessage({ ...BASE_INPUT, apiKeyId: "key_ghost" }),
    ).rejects.toMatchObject({ statusCode: 404, code: "NOT_FOUND" });
  });

  it("throws 404 when the API key belongs to another organization", async () => {
    mockCreateDb({
      inserted: [INSERTED_ROW],
      apiKey: [{ organizationId: "org_other" }],
    });

    await expect(
      createEmailMessage({ ...BASE_INPUT, apiKeyId: "key_foreign" }),
    ).rejects.toMatchObject({ statusCode: 404, code: "NOT_FOUND" });
  });
});
