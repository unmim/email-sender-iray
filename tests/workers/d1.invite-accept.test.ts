import { describe, it, expect, beforeAll } from "vitest";
import { eq, and, count } from "drizzle-orm";
import { createD1Db } from "@/lib/db/d1-client";
import { sha256Hex } from "@/lib/crypto";
import { organizations, organizationInvites, organizationMembers, user } from "@/lib/db/schema";
import { env } from "cloudflare:workers";
import type { D1Db } from "@/lib/db/d1-client";

let db: D1Db;

const ORG = "org_invite_accept";
const ADMIN = "user_invite_admin";
const INVITEE = "user_invitee_accept";
const INVITE = "inv_accept_001";
const TOKEN = "abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789";
const now = new Date().toISOString();
const future = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();

async function seedInviteWorld(): Promise<void> {
  await db.insert(organizations).values({
    id: ORG,
    name: "Invite Accept Org",
    slug: "org-invite-accept",
    createdAt: now,
    updatedAt: now,
  });
  await db.insert(user).values([
    {
      id: ADMIN,
      name: "Invite Admin",
      email: "invite-admin@accept.test",
      emailVerified: true,
      role: "user",
      banned: false,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: INVITEE,
      name: "Invitee",
      email: "invitee@accept.test",
      emailVerified: true,
      role: "user",
      banned: false,
      createdAt: now,
      updatedAt: now,
    },
  ]);
  await db.insert(organizationMembers).values({
    id: "mem_invite_admin",
    organizationId: ORG,
    userId: ADMIN,
    role: "owner",
    createdAt: now,
  });
  await db.insert(organizationInvites).values({
    id: INVITE,
    organizationId: ORG,
    email: "invitee@accept.test",
    role: "member",
    tokenHash: await sha256Hex(TOKEN),
    invitedByUserId: ADMIN,
    expiresAt: future,
    acceptedAt: null,
    createdAt: now,
  });
}

async function memberCount(): Promise<number> {
  const [row] = await db
    .select({ value: count() })
    .from(organizationMembers)
    .where(
      and(eq(organizationMembers.organizationId, ORG), eq(organizationMembers.userId, INVITEE)),
    );
  return row?.value ?? 0;
}

describe("Invite accept claim - D1", () => {
  beforeAll(async () => {
    db = createD1Db(env.DB);
    await seedInviteWorld();
  });

  it("claims the invite exactly once under concurrent accepts", async () => {
    const claim = (memberId: string): Promise<unknown> =>
      db.batch([
        db
          .update(organizationInvites)
          .set({ acceptedAt: now })
          .where(eq(organizationInvites.id, INVITE)),
        db.insert(organizationMembers).values({
          id: memberId,
          organizationId: ORG,
          userId: INVITEE,
          role: "member",
          createdAt: now,
        }),
      ]);

    const results = await Promise.allSettled([
      claim("mem_invite_race_a"),
      claim("mem_invite_race_b"),
    ]);

    const fulfilled = results.filter((r) => r.status === "fulfilled");
    const rejected = results.filter((r) => r.status === "rejected");
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(await memberCount()).toBe(1);

    const [invite] = await db
      .select()
      .from(organizationInvites)
      .where(eq(organizationInvites.id, INVITE))
      .limit(1);
    expect(invite?.acceptedAt).toBe(now);
  });

  it("a repeat claim cannot create a second membership", async () => {
    await expect(
      db.batch([
        db
          .update(organizationInvites)
          .set({ acceptedAt: now })
          .where(eq(organizationInvites.id, INVITE)),
        db.insert(organizationMembers).values({
          id: "mem_invite_repeat",
          organizationId: ORG,
          userId: INVITEE,
          role: "member",
          createdAt: now,
        }),
      ]),
    ).rejects.toThrow();
    expect(await memberCount()).toBe(1);
  });

  it("invite token hashes are unique — a duplicate hash insert fails", async () => {
    await expect(
      db.insert(organizationInvites).values({
        id: "inv_accept_dupe",
        organizationId: ORG,
        email: "other@accept.test",
        role: "member",
        tokenHash: await sha256Hex(TOKEN),
        invitedByUserId: ADMIN,
        expiresAt: future,
        acceptedAt: null,
        createdAt: now,
      }),
    ).rejects.toThrow();
  });

  it("finds the invite by token hash but never by the raw token", async () => {
    const tokenHash = await sha256Hex(TOKEN);
    const [byHash] = await db
      .select({ id: organizationInvites.id })
      .from(organizationInvites)
      .where(eq(organizationInvites.tokenHash, tokenHash))
      .limit(1);
    expect(byHash?.id).toBe(INVITE);

    const [byRaw] = await db
      .select({ id: organizationInvites.id })
      .from(organizationInvites)
      .where(eq(organizationInvites.tokenHash, TOKEN))
      .limit(1);
    expect(byRaw).toBeUndefined();
  });
});
