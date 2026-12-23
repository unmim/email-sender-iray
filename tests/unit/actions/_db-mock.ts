import { vi } from "vitest";
import type { getDb } from "@/lib/db/db";
import type { verifyOrganizationMembership } from "@/lib/services/auth";

export type Row = Record<string, unknown>;

type Db = ReturnType<typeof getDb>;
type Membership = Awaited<ReturnType<typeof verifyOrganizationMembership>>;

export type DbHistory = Array<{ method: string; args: unknown[] }>;

export interface DbMockConfig {
  selectRows?: Row[][];
  insertRows?: Row[];
  insertError?: Error;
  updateRows?: Row[];
  updateError?: Error;
  deleteRows?: Row[];
  deleteError?: Error;
}

export interface DbMock {
  db: Db;
  values: ReturnType<typeof vi.fn>;
  set: ReturnType<typeof vi.fn>;
  history: DbHistory;
}

export function membershipWithRole(role: string): Membership {
  return { role } as unknown as Membership;
}

export function argsFor(history: DbHistory, method: string): unknown[][] {
  return history.filter((entry) => entry.method === method).map((entry) => entry.args);
}

const CHAIN_METHODS = [
  "select",
  "from",
  "where",
  "orderBy",
  "limit",
  "offset",
  "innerJoin",
  "leftJoin",
] as const;

export function mockDb(config: DbMockConfig = {}): DbMock {
  const selectQueue = config.selectRows ?? [];
  const history: DbHistory = [];
  let selectIndex = 0;

  const makeNode = (): Record<string, unknown> => {
    const node: Record<string, unknown> = {};
    node.then = (
      onfulfilled?: ((value: Row[]) => unknown) | null,
      onrejected?: ((reason: unknown) => unknown) | null,
    ): Promise<unknown> => {
      const rows = selectQueue[selectIndex] ?? [];
      selectIndex += 1;
      return Promise.resolve(rows).then(onfulfilled, onrejected);
    };
    for (const method of CHAIN_METHODS) {
      node[method] = (...args: unknown[]): Record<string, unknown> => {
        history.push({ method, args });
        return makeNode();
      };
    }
    return node;
  };

  const makeReturning = (rows: Row[] | undefined, error: Error | undefined) =>
    vi.fn((): Promise<Row[]> => {
      if (error) {
        return Promise.reject(error);
      }
      return Promise.resolve(rows ?? []);
    });

  const values = vi.fn((payload: Row): Record<string, unknown> => {
    history.push({ method: "values", args: [payload] });
    const conflict = {
      returning: makeReturning(config.insertRows, config.insertError),
      onConflictDoNothing: (): Record<string, unknown> => ({
        returning: makeReturning(config.insertRows, config.insertError),
      }),
    };
    return conflict;
  });

  const set = vi.fn((payload: Row): Record<string, unknown> => {
    history.push({ method: "set", args: [payload] });
    return {
      where: (...args: unknown[]): Record<string, unknown> => {
        history.push({ method: "updateWhere", args });
        return {
          returning: makeReturning(config.updateRows, config.updateError),
        };
      },
    };
  });

  const db = {
    select: (...args: unknown[]): Record<string, unknown> => {
      history.push({ method: "select", args });
      return makeNode();
    },
    insert: (...args: unknown[]): Record<string, unknown> => {
      history.push({ method: "insert", args });
      return { values };
    },
    update: (...args: unknown[]): Record<string, unknown> => {
      history.push({ method: "update", args });
      return { set };
    },
    delete: (...args: unknown[]): Record<string, unknown> => {
      history.push({ method: "delete", args });
      return {
        where: (...whereArgs: unknown[]): Record<string, unknown> => {
          history.push({ method: "deleteWhere", args: whereArgs });
          return {
            returning: makeReturning(config.deleteRows, config.deleteError),
          };
        },
      };
    },
    batch: (...args: unknown[]): Promise<unknown[]> => {
      history.push({ method: "batch", args });
      const statements = Array.isArray(args[0]) ? (args[0] as unknown[]) : [];
      return Promise.all(statements.map((statement) => Promise.resolve(statement)));
    },
  };

  return { db: db as unknown as Db, values, set, history };
}
