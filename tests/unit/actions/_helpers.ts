import { vi } from "vitest";

vi.mock("@/lib/db/db", () => ({ getDb: vi.fn() }));
vi.mock("@/lib/services/auth", () => ({
  getAuthenticatedSession: vi.fn(),
  verifyOrganizationMembership: vi.fn(),
  requireAdmin: vi.fn(),
}));

import { getDb } from "@/lib/db/db";
import {
  getAuthenticatedSession,
  verifyOrganizationMembership,
  requireAdmin,
} from "@/lib/services/auth";

export const mockedGetDb = vi.mocked(getDb);
export const mockedGetSession = vi.mocked(getAuthenticatedSession);
export const mockedVerifyMembership = vi.mocked(verifyOrganizationMembership);
export const mockedRequireAdmin = vi.mocked(requireAdmin);

type Membership = Awaited<ReturnType<typeof verifyOrganizationMembership>>;

export function membershipWithRole(role: string, userId = "user_1"): Membership {
  return {
    id: "mem_1",
    organizationId: "org_1",
    userId,
    role,
    user: { id: userId, email: "u@test.com", name: "U", role },
  } as unknown as Membership;
}

export function adminSession(): Awaited<ReturnType<typeof getAuthenticatedSession>> {
  return {
    user: {
      id: "user_1",
      email: "admin@test.com",
      name: "Admin",
      role: "admin",
    },
    session: { id: "sess_1" },
  } as unknown as Awaited<ReturnType<typeof getAuthenticatedSession>>;
}

export function resetActionMocks(): void {
  vi.resetAllMocks();
  mockedVerifyMembership.mockResolvedValue(membershipWithRole("owner"));
  mockedGetSession.mockResolvedValue(adminSession());
  mockedRequireAdmin.mockResolvedValue(adminSession());
}

export function mockSelectChain(rowsByCall: Record<string, unknown>[][]): {
  where: ReturnType<typeof vi.fn>;
  limit: ReturnType<typeof vi.fn>;
} {
  let call = 0;
  const where = vi.fn().mockReturnThis();
  const limit = vi.fn(() => {
    const rows = rowsByCall[call] ?? [];
    call += 1;
    return Promise.resolve(rows);
  });
  const chain = {
    select: vi.fn().mockReturnThis(),
    from: vi.fn().mockReturnThis(),
    leftJoin: vi.fn().mockReturnThis(),
    innerJoin: vi.fn().mockReturnThis(),
    where,
    orderBy: vi.fn().mockReturnThis(),
    limit,
    offset: vi.fn().mockReturnThis(),
  };
  mockedGetDb.mockReturnValue(chain as unknown as ReturnType<typeof getDb>);
  return { where, limit };
}

export function mockSelectAlways(rows: Record<string, unknown>[]): void {
  mockSelectChain([rows, rows, rows, rows, rows, rows, rows, rows]);
}

export function mockInsertReturning(rows: Record<string, unknown>[]): {
  values: ReturnType<typeof vi.fn>;
} {
  const values = vi.fn().mockReturnThis();
  const chain = {
    insert: vi.fn().mockReturnThis(),
    values,
    returning: vi.fn().mockResolvedValue(rows),
  };
  const selectChain = {
    select: vi.fn().mockReturnThis(),
    from: vi.fn().mockReturnThis(),
    where: vi.fn().mockResolvedValue([]),
    limit: vi.fn().mockResolvedValue([]),
  };
  mockedGetDb.mockReturnValue({
    insert: chain.insert,
    values,
    returning: chain.returning,
    select: selectChain.select,
    from: selectChain.from,
    where: selectChain.where,
    limit: selectChain.limit,
    update: vi.fn().mockReturnValue({
      set: vi.fn().mockReturnThis(),
      where: vi.fn().mockReturnThis(),
      returning: vi.fn().mockResolvedValue(rows),
    }),
    delete: vi.fn().mockReturnValue({
      where: vi.fn().mockReturnThis(),
      returning: vi.fn().mockResolvedValue(rows),
    }),
    batch: vi.fn().mockResolvedValue([]),
  } as unknown as ReturnType<typeof getDb>);
  return { values };
}

export function mockUpdateReturning(rows: Record<string, unknown>[]): {
  set: ReturnType<typeof vi.fn>;
} {
  const set = vi.fn().mockReturnThis();
  const returning = vi.fn().mockResolvedValue(rows);
  const selectChain = {
    select: vi.fn().mockReturnThis(),
    from: vi.fn().mockReturnThis(),
    where: vi.fn().mockReturnThis(),
    limit: vi.fn().mockResolvedValue([]),
  };
  mockedGetDb.mockReturnValue({
    update: vi.fn().mockReturnValue({ set, where: vi.fn().mockReturnThis(), returning }),
    select: selectChain.select,
    from: selectChain.from,
    where: selectChain.where,
    limit: selectChain.limit,
    insert: vi.fn().mockReturnValue({
      values: vi.fn().mockReturnThis(),
      returning: vi.fn().mockResolvedValue(rows),
    }),
    delete: vi.fn().mockReturnValue({
      where: vi.fn().mockReturnThis(),
      returning: vi.fn().mockResolvedValue(rows),
    }),
    batch: vi.fn().mockResolvedValue([]),
  } as unknown as ReturnType<typeof getDb>);
  return { set };
}

export function mockDeleteReturning(rows: Record<string, unknown>[], error?: Error): void {
  const returning = error ? vi.fn().mockRejectedValue(error) : vi.fn().mockResolvedValue(rows);
  mockedGetDb.mockReturnValue({
    delete: vi.fn().mockReturnValue({
      where: vi.fn().mockReturnThis(),
      returning,
    }),
    select: vi.fn().mockReturnValue({
      from: vi.fn().mockReturnThis(),
      where: vi.fn().mockReturnThis(),
      limit: vi.fn().mockResolvedValue([]),
    }),
    update: vi.fn().mockReturnValue({
      set: vi.fn().mockReturnThis(),
      where: vi.fn().mockReturnThis(),
      returning: vi.fn().mockResolvedValue(rows),
    }),
    insert: vi.fn().mockReturnValue({
      values: vi.fn().mockReturnThis(),
      returning: vi.fn().mockResolvedValue(rows),
    }),
    batch: vi.fn().mockResolvedValue([]),
  } as unknown as ReturnType<typeof getDb>);
}

export function mockBatch(batchImpl?: ReturnType<typeof vi.fn>): {
  batch: ReturnType<typeof vi.fn>;
  values: ReturnType<typeof vi.fn>;
} {
  const values = vi.fn().mockReturnThis();
  const batch = batchImpl ?? vi.fn().mockResolvedValue([]);
  mockedGetDb.mockReturnValue({
    batch,
    insert: vi.fn().mockReturnValue({ values, returning: vi.fn().mockResolvedValue([]) }),
    select: vi.fn().mockReturnValue({
      from: vi.fn().mockReturnThis(),
      where: vi.fn().mockReturnThis(),
      limit: vi.fn().mockResolvedValue([]),
    }),
    update: vi.fn().mockReturnValue({
      set: vi.fn().mockReturnThis(),
      where: vi.fn().mockReturnThis(),
      returning: vi.fn().mockResolvedValue([]),
    }),
    delete: vi.fn().mockReturnValue({
      where: vi.fn().mockReturnThis(),
      returning: vi.fn().mockResolvedValue([]),
    }),
  } as unknown as ReturnType<typeof getDb>);
  return { batch, values };
}

export function uniqueConstraintError(message = "UNIQUE constraint failed: slug"): Error {
  const d1 = new Error(`D1_ERROR: ${message}`);
  return new Error("Failed query: insert", { cause: d1 });
}

export function fkConstraintError(): Error {
  const d1 = new Error(
    "D1_ERROR: FOREIGN KEY constraint failed: SQLITE_CONSTRAINT (extended: SQLITE_CONSTRAINT_TRIGGER)",
  );
  return new Error("Failed query: delete", { cause: d1 });
}
