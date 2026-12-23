import { cache } from "react";
import { env } from "cloudflare:workers";
import { createD1Db } from "./d1-client";

/**
 * Better Auth's drizzle adapter passes raw Date objects for timestamp fields
 * (createdAt, updatedAt, expiresAt). SQLite/D1 only accepts strings for text
 * columns. The adapter factory has a `supportsDates: false` flag that should
 * convert Date → ISO string, but the drizzle adapter doesn't set it for SQLite.
 *
 * Date conversion lives in `./d1-client` so plain Workers (queue consumer,
 * cron) can build a client without the React `cache` wrapper below.
 */
export const getDb = cache(() => {
  return createD1Db(env.DB);
});
