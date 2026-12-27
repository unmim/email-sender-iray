import { describe, expect, it } from "vitest";
import { createServer } from "node:net";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  ensurePortAvailable,
  PerfServerError,
  rewriteDevVarsUrls,
} from "../../../performance/lib/server.ts";

async function withListener(action: (port: number) => Promise<void>): Promise<void> {
  const server = createServer();
  await new Promise<void>((resolvePromise) =>
    server.listen(0, "127.0.0.1", () => resolvePromise()),
  );
  const address = server.address();
  const port = typeof address === "object" && address !== null ? address.port : 0;
  try {
    await action(port);
  } finally {
    await new Promise<void>((resolvePromise) => server.close(() => resolvePromise()));
  }
}

describe("ensurePortAvailable", () => {
  it("rejects an occupied port even when the holder never sends HTTP data", async () => {
    await withListener(async (port) => {
      await expect(ensurePortAvailable("127.0.0.1", port)).rejects.toThrow(PerfServerError);
    });
  });

  it("accepts a free port", async () => {
    const server = createServer();
    await new Promise<void>((resolvePromise) =>
      server.listen(0, "127.0.0.1", () => resolvePromise()),
    );
    const address = server.address();
    const port = typeof address === "object" && address !== null ? address.port : 0;
    await new Promise<void>((resolvePromise) => server.close(() => resolvePromise()));
    await expect(ensurePortAvailable("127.0.0.1", port)).resolves.toBeUndefined();
  });
});

describe("rewriteDevVarsUrls", () => {
  it("rewrites only the URL keys and never touches secrets", () => {
    const dir = mkdtempSync(join(tmpdir(), "esiray-perf-devvars-"));
    try {
      const devVarsDir = join(dir, "dist", "server");
      mkdirSync(devVarsDir, { recursive: true });
      const original = [
        "NEXT_PUBLIC_APP_URL=http://localhost:3000",
        "BETTER_AUTH_SECRET=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        "BETTER_AUTH_URL=http://localhost:3000",
        "ADMIN_PASSWORD=admin123",
      ].join("\n");
      writeFileSync(join(devVarsDir, ".dev.vars"), original, "utf8");

      rewriteDevVarsUrls(dir, "127.0.0.1", 3311);

      const rewritten = readFileSync(join(devVarsDir, ".dev.vars"), "utf8");
      expect(rewritten).toContain("BETTER_AUTH_URL=http://127.0.0.1:3311");
      expect(rewritten).toContain("NEXT_PUBLIC_APP_URL=http://127.0.0.1:3311");
      expect(rewritten).toContain("BETTER_AUTH_SECRET=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa");
      expect(rewritten).toContain("ADMIN_PASSWORD=admin123");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("fails when the build output is missing", () => {
    const dir = mkdtempSync(join(tmpdir(), "esiray-perf-devvars-"));
    try {
      expect(() => rewriteDevVarsUrls(dir, "127.0.0.1", 3311)).toThrow(PerfServerError);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
