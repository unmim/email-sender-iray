import { env } from "cloudflare:workers";
import { beforeAll } from "vitest";

interface MigrationRow {
  name: string;
}

interface GlobImporter {
  glob: (pattern: string, options: Record<string, unknown>) => Record<string, unknown>;
}

interface SqlMigration {
  name: string;
  queries: string[];
}

const migrationFiles = (import.meta as unknown as GlobImporter).glob("../../drizzle/*.sql", {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;

function toMigrations(rawFiles: Record<string, string>): SqlMigration[] {
  return Object.entries(rawFiles)
    .map(([filePath, sql]) => ({
      name: filePath.split("/").pop() ?? filePath,
      queries: sql
        .split("--> statement-breakpoint")
        .map((query) => query.replace(/\n/g, " ").replace(/\t/g, " ").replace(/\s+/g, " ").trim())
        .filter((query) => query.length > 0),
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

beforeAll(async () => {
  const migrations = toMigrations(migrationFiles);

  await env.DB.exec(
    "CREATE TABLE IF NOT EXISTS d1_migrations (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL)",
  );

  const appliedResult = await env.DB.prepare("SELECT name FROM d1_migrations").all<MigrationRow>();
  const appliedNames = new Set(
    (appliedResult.results as unknown as MigrationRow[]).map((row) => row.name),
  );

  for (const migration of migrations) {
    if (appliedNames.has(migration.name)) {
      continue;
    }
    for (const query of migration.queries) {
      await env.DB.exec(query);
    }
    await env.DB.prepare("INSERT INTO d1_migrations (name, applied_at) VALUES (?, ?)")
      .bind(migration.name, new Date().toISOString())
      .run();
  }
});
