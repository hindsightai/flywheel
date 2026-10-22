import { createHash, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { and, eq, isNull, sql } from "drizzle-orm";
import { boardApiKeys, cliAuthChallenges, companyMembers, instanceUserRoles, invites, joinRequests, newId, users, type Database } from "@hindsight-os/db";
import {
  slugify,
  type AcceptInviteRequest,
  type AcceptInviteResponse,
  type BoardApiKey,
  type ChangePasswordRequest,
  type ClaimInstanceRequest,
  type CliAuthResult,
  type CreateBoardApiKeyRequest,
  type CreateInviteRequest,
  type CreatedBoardApiKey,
  type CreatedInvite,
  type Invite,
  type InviteLanding,
  type MemberRole,
  type SignInRequest,
  type UpdateProfileRequest,
  type User,
} from "@hindsight-os/shared";
import { hashPassword, needsRehash, verifyPassword } from "../auth/passwords";
import { SESSION_LIFETIME_MS, generateSessionToken, hashSessionToken } from "../auth/session-tokens";
import { isUniqueViolation } from "../db/errors";
import { ConflictError, DomainError, NotFoundError, UnauthorizedError, ValidationError } from "../errors";
import * as companyRepo from "../repos/companies";
import * as sessionRepo from "../repos/auth-sessions";
import { toUser } from "../repos/users";

export interface AuthServiceDeps {
  db: Database;
  /** Where an invite link points. The web and the API share an origin, so this is the instance's own base URL. */
  publicUrl: string;
  now?: () => Date;
}

/** `hos_bk_` + 32 hex. A person's key, kept apart from an agent's `hos_ak_` so a log line says which it is. */
export const BOARD_KEY_PREFIX = "hos_bk_";

/**
 * The user-code alphabet: no I, O, 0, 1, or 5/S. A person reads this off a terminal and types it into a
 * browser, and every character that can be misread is a support request.
 */
const USER_CODE_ALPHABET = "ABCDEFGHJKLMNPQRTUVWXYZ2346789";

export function createAuthService(deps: AuthServiceDeps) {
  const { db } = deps;
  const now = deps.now ?? (() => new Date());
  const digest = (value: string) => createHash("sha256").update(value).digest("hex");
  const gone = (what: string) => new DomainError("link_no_longer_valid", 410, what);

  /** A handle nobody already has. Tries the obvious one, then suffixes, rather than failing on a common name. */
  async function freeSlug(desired: string): Promise<string> {
    const base = slugify(desired) || `u-${randomBytes(4).toString("hex")}`;
    for (let attempt = 0; attempt < 50; attempt += 1) {
      const candidate = attempt === 0 ? base : `${base}-${attempt + 1}`;
      const [taken] = await db.select({ id: users.id }).from(users).where(eq(users.slug, candidate)).limit(1);
      if (!taken) return candidate;
    }
    return `${base}-${randomBytes(4).toString("hex")}`;
  }

  async function mintSession(userId: string, userAgent: string | null, ip: string | null): Promise<string> {
    const { token, tokenHash } = generateSessionToken();
    await sessionRepo.createSession(db, { id: newId(), userId, tokenHash, expiresAt: new Date(now().getTime() + SESSION_LIFETIME_MS), userAgent, createdIp: ip });
    return token;
  }

  /**
   * Lookup by address, matching the unique index rather than the column.
   *
   * The index is on `lower(email)`, so this must be too — comparing the column directly would let
   * `Dana@example.com` fail to find the row the index considers the same person, and the account would look
   * missing to its owner while refusing to be registered again.
   */
  async function byEmail(email: string): Promise<typeof users.$inferSelect | null> {
    const [row] = await db
      .select()
      .from(users)
      .where(and(sql`lower(${users.email}) = lower(${email})`, isNull(users.archivedAt)))
      .limit(1);
    return row ?? null;
  }

  return {
    async claimed(): Promise<boolean> {
      return sessionRepo.instanceIsClaimed(db);
    },

    /**
     * The first sign-up, which turns an open local instance into one that needs a password.
     *
     * It makes the claimer an owner of every company already on the instance. That is not generosity: those
     * companies were made in local mode by this very person, and leaving them ownerless would strand them.
     */
    async claimInstance(input: ClaimInstanceRequest, userAgent: string | null, ip: string | null): Promise<{ user: User; token: string }> {
      if (await sessionRepo.instanceIsClaimed(db)) throw new ConflictError("This instance has already been claimed", { field: "email" });
      const existing = await byEmail(input.email);
      const passwordHash = await hashPassword(input.password);
      const result = await db.transaction(async (tx) => {
        // The seeded local operator is reused rather than left beside a second account: every row in the
        // database that says "the operator did this" has to keep meaning the person now signing in.
        const operator = await tx.select().from(users).orderBy(users.createdAt, users.id).limit(1);
        const seeded = operator[0];
        const reuse = existing ?? (seeded && !seeded.email ? seeded : null);
        const id = reuse?.id ?? newId();
        if (reuse) {
          await tx.update(users).set({ displayName: input.displayName, email: input.email }).where(eq(users.id, id));
        } else {
          await tx.insert(users).values({ id, slug: await freeSlug(input.displayName), displayName: input.displayName, email: input.email, avatarSeed: id });
        }
        await sessionRepo.setPassword(tx, id, passwordHash, now());
        // The person who claims the instance administers it. Nobody else could: there is nobody else.
        await tx.insert(instanceUserRoles).values({ userId: id, role: "instance_admin" }).onConflictDoNothing();
        for (const companyId of await companyRepo.listCompanyIds(tx)) {
          await tx.insert(companyMembers).values({ companyId, userId: id, role: "owner" }).onConflictDoNothing();
        }
        const [row] = await tx.select().from(users).where(eq(users.id, id)).limit(1);
        if (!row) throw new Error("the claimed user vanished inside its own transaction");
        return toUser(row);
      });
      return { user: result, token: await mintSession(result.id, userAgent, ip) };
    },

    /**
     * Sign in, or refuse without saying which half was wrong.
     *
     * A missing account and a wrong password are the same answer and take the same time: the hash is verified
     * against a dummy when there is no account, so the response time does not tell an attacker which addresses
     * are registered.
     */
    async signIn(input: SignInRequest, userAgent: string | null, ip: string | null): Promise<{ user: User; token: string }> {
      const row = await byEmail(input.email);
      const stored = row ? await sessionRepo.findPasswordHash(db, row.id) : null;
      const ok = await verifyPassword(input.password, stored ?? DUMMY_HASH);
      if (!row || !stored || !ok) throw new UnauthorizedError("That email and password do not match an account");
      if (needsRehash(stored)) await sessionRepo.setPassword(db, row.id, await hashPassword(input.password), now());
      await db.update(users).set({ lastSeenAt: now() }).where(eq(users.id, row.id));
      return { user: toUser(row), token: await mintSession(row.id, userAgent, ip) };
    },

    async signOut(sessionId: string | undefined): Promise<void> {
      if (sessionId) await sessionRepo.revokeSession(db, sessionId, now());
    },

    /** Changing a password ends every other session: that is what a person does when they think one leaked. */
    async changePassword(user: User, input: ChangePasswordRequest, keepSessionId: string | undefined): Promise<void> {
      const stored = await sessionRepo.findPasswordHash(db, user.id);
      if (!stored) throw new ValidationError("This account has no password to change", { field: "currentPassword" });
      if (!(await verifyPassword(input.currentPassword, stored))) throw new ValidationError("That is not your current password", { field: "currentPassword" });
      await sessionRepo.setPassword(db, user.id, await hashPassword(input.newPassword), now());
      await sessionRepo.revokeAllSessionsForUser(db, user.id, now(), keepSessionId);
    },

    async updateProfile(user: User, input: UpdateProfileRequest): Promise<User> {
      const changes: Partial<typeof users.$inferInsert> = {};
      if (input.displayName !== undefined) changes.displayName = input.displayName;
      if (input.slug !== undefined) changes.slug = input.slug;
      if (input.title !== undefined) changes.title = input.title;
      if (input.bio !== undefined) changes.bio = input.bio;
      if (input.timezone !== undefined) changes.timezone = input.timezone;
      if (Object.keys(changes).length === 0) return user;
      try {
        const [row] = await db.update(users).set(changes).where(eq(users.id, user.id)).returning();
        if (!row) throw new NotFoundError("User not found");
        return toUser(row);
      } catch (err) {
        if (isUniqueViolation(err)) throw new ConflictError("That handle is already taken", { field: "slug" });
        throw err;
      }
    },

    // ---- invites ----

    async createInvite(companyId: string | null, input: CreateInviteRequest, createdByUserId: string): Promise<CreatedInvite> {
      const token = `${randomBytes(24).toString("hex")}`;
      const id = newId();
      const expiresAt = new Date(now().getTime() + input.expiresInDays * 24 * 60 * 60 * 1000);
      await db.insert(invites).values({
        id,
        companyId,
        type: input.type,
        email: input.email ?? null,
        role: input.role,
        tokenHash: digest(token),
        expiresAt,
        createdByUserId,
      });
      const [row] = await db.select().from(invites).where(eq(invites.id, id)).limit(1);
      if (!row) throw new Error("the invite vanished after insert");
      return { invite: toInvite(row), token, url: `${deps.publicUrl.replace(/\/$/, "")}/invites/${token}` };
    },

    async listInvites(companyId: string): Promise<Invite[]> {
      const rows = await db.select().from(invites).where(eq(invites.companyId, companyId));
      return rows.map(toInvite).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    },

    async findInvite(inviteId: string): Promise<Invite | null> {
      const [row] = await db.select().from(invites).where(eq(invites.id, inviteId)).limit(1);
      return row ? toInvite(row) : null;
    },

    async revokeInvite(inviteId: string): Promise<void> {
      const updated = await db
        .update(invites)
        .set({ revokedAt: now() })
        .where(and(eq(invites.id, inviteId), isNull(invites.revokedAt), isNull(invites.acceptedAt)))
        .returning({ id: invites.id });
      if (updated.length === 0) throw new NotFoundError("Invite not found, or already used");
    },

    /** What the holder of a link is shown. Thin on purpose: a link can be forwarded. */
    async inviteLanding(token: string): Promise<InviteLanding> {
      const row = await liveInvite(token);
      const company = row.companyId ? await companyRepo.findCompanyById(db, row.companyId) : null;
      const inviter = row.createdByUserId ? await db.select({ displayName: users.displayName }).from(users).where(eq(users.id, row.createdByUserId)).limit(1) : [];
      return {
        companyName: company?.name ?? null,
        companySlug: company?.slug ?? null,
        invitedBy: inviter[0]?.displayName ?? null,
        role: row.role,
        type: row.type,
        email: row.email,
        emailHasAccount: row.email ? (await byEmail(row.email)) !== null : false,
      };
    },

    /**
     * Accepting is also a sign-in, which is the one step this removes: the alternative is accept, then be
     * shown a login screen, then sign in with credentials you created three seconds ago.
     */
    async acceptInvite(token: string, input: AcceptInviteRequest, actingUser: User | null, userAgent: string | null, ip: string | null): Promise<{ result: AcceptInviteResponse; token: string | null }> {
      const row = await liveInvite(token);
      const company = row.companyId ? await companyRepo.findCompanyById(db, row.companyId) : null;
      let user = actingUser;
      let session: string | null = null;
      if (!user) {
        if (!row.email) throw new ValidationError("Sign in before accepting this invitation");
        const existing = await byEmail(row.email);
        if (existing) {
          // An account already exists for the address: they must sign in, not re-register with a new password.
          throw new UnauthorizedError("Sign in to accept this invitation");
        }
        if (!input.password || !input.displayName) throw new ValidationError("Choose a name and a password to accept this invitation", { field: "password" });
        const id = newId();
        await db.insert(users).values({ id, slug: await freeSlug(input.displayName), displayName: input.displayName, email: row.email, avatarSeed: id });
        await sessionRepo.setPassword(db, id, await hashPassword(input.password), now());
        const [created] = await db.select().from(users).where(eq(users.id, id)).limit(1);
        if (!created) throw new Error("the invited user vanished after insert");
        user = toUser(created);
        session = await mintSession(user.id, userAgent, ip);
      }
      const member = user;
      await db.transaction(async (tx) => {
        if (row.companyId) await tx.insert(companyMembers).values({ companyId: row.companyId, userId: member.id, role: row.role }).onConflictDoNothing();
        const claimed = await tx
          .update(invites)
          .set({ acceptedAt: now(), acceptedByUserId: member.id })
          .where(and(eq(invites.id, row.id), isNull(invites.acceptedAt), isNull(invites.revokedAt)))
          .returning({ id: invites.id });
        // Single-use, enforced by the update's own predicate rather than by the read above: two people
        // presenting the same link at once would both pass a check-then-act.
        if (claimed.length === 0) throw gone("This invitation has already been used");
      });
      return { result: { user: member, companyId: row.companyId, companySlug: company?.slug ?? null }, token: session };
    },

    // ---- join requests ----

    async requestToJoin(companyId: string, userId: string, kind: "human" | "agent" | "both", note: string): Promise<void> {
      try {
        await db.insert(joinRequests).values({ id: newId(), companyId, kind, requestedByUserId: userId, note, status: "pending" });
      } catch (err) {
        if (isUniqueViolation(err)) throw new ConflictError("You already have a request waiting for this company");
        throw err;
      }
    },

    async decideJoinRequest(companyId: string, requestId: string, decision: "approved" | "rejected", role: MemberRole, decidedByUserId: string): Promise<void> {
      const [row] = await db
        .select()
        .from(joinRequests)
        .where(and(eq(joinRequests.id, requestId), eq(joinRequests.companyId, companyId), eq(joinRequests.status, "pending")))
        .limit(1);
      if (!row) throw new NotFoundError("Join request not found, or already decided");
      await db.transaction(async (tx) => {
        await tx.update(joinRequests).set({ status: decision, decidedAt: now(), decidedByUserId }).where(eq(joinRequests.id, requestId));
        if (decision === "approved") await tx.insert(companyMembers).values({ companyId, userId: row.requestedByUserId, role }).onConflictDoNothing();
      });
    },

    // ---- board API keys ----

    async createBoardKey(userId: string, input: CreateBoardApiKeyRequest): Promise<CreatedBoardApiKey> {
      const token = `${BOARD_KEY_PREFIX}${randomBytes(16).toString("hex")}`;
      const id = newId();
      await db.insert(boardApiKeys).values({ id, userId, companyId: input.companyId, name: input.name, keyHash: digest(token), lastFour: token.slice(-4) });
      const [row] = await db.select().from(boardApiKeys).where(eq(boardApiKeys.id, id)).limit(1);
      if (!row) throw new Error("the key vanished after insert");
      return { key: toBoardKey(row), token };
    },

    async listBoardKeys(userId: string): Promise<BoardApiKey[]> {
      const rows = await db.select().from(boardApiKeys).where(and(eq(boardApiKeys.userId, userId), isNull(boardApiKeys.revokedAt)));
      return rows.map(toBoardKey);
    },

    async revokeBoardKey(userId: string, keyId: string): Promise<void> {
      const updated = await db
        .update(boardApiKeys)
        .set({ revokedAt: now() })
        .where(and(eq(boardApiKeys.id, keyId), eq(boardApiKeys.userId, userId), isNull(boardApiKeys.revokedAt)))
        .returning({ id: boardApiKeys.id });
      if (updated.length === 0) throw new NotFoundError("Key not found");
    },

    // ---- CLI device login ----

    async startCliAuth(label: string): Promise<{ id: string; userCode: string; deviceCode: string; expiresAt: Date }> {
      const deviceCode = randomBytes(32).toString("hex");
      const id = newId();
      const expiresAt = new Date(now().getTime() + 15 * 60 * 1000);
      for (let attempt = 0; attempt < 10; attempt += 1) {
        const userCode = `${code(4)}-${code(4)}`;
        try {
          await db.insert(cliAuthChallenges).values({ id, deviceCodeHash: digest(deviceCode), userCode, label, expiresAt });
          return { id, userCode, deviceCode, expiresAt };
        } catch (err) {
          if (!isUniqueViolation(err)) throw err;
        }
      }
      throw new ConflictError("Could not allocate a device code; try again");
    },

    /** The browser side: a signed-in person approves the code their terminal is showing. */
    async approveCliAuth(userCode: string, userId: string): Promise<void> {
      const [row] = await db.select().from(cliAuthChallenges).where(eq(cliAuthChallenges.userCode, userCode.toUpperCase())).limit(1);
      if (!row || row.status !== "pending") throw new NotFoundError("That code is not waiting for approval");
      if (row.expiresAt <= now()) throw gone("That code has expired");
      const token = await mintSession(userId, "cli", null);
      await db.update(cliAuthChallenges).set({ status: "approved", userId, approvedAt: now(), tokenHash: hashSessionToken(token) }).where(eq(cliAuthChallenges.id, row.id));
      // The plaintext goes nowhere but the terminal, so it is stashed for exactly one collection.
      pendingCliTokens.set(row.id, token);
    },

    async cancelCliAuth(userCode: string): Promise<void> {
      await db.update(cliAuthChallenges).set({ status: "cancelled" }).where(and(eq(cliAuthChallenges.userCode, userCode.toUpperCase()), eq(cliAuthChallenges.status, "pending")));
    },

    /**
     * The terminal collecting its session, exactly once.
     *
     * The device code is compared in constant time against the stored digest, and the row moves to `collected`
     * in the same update that reads it, so a second poll with the same device code gets nothing.
     */
    async collectCliAuth(deviceCode: string): Promise<CliAuthResult> {
      const [row] = await db.select().from(cliAuthChallenges).where(eq(cliAuthChallenges.deviceCodeHash, digest(deviceCode))).limit(1);
      if (!row) return { status: "expired", token: null, user: null };
      if (!timingSafeEqual(Buffer.from(row.deviceCodeHash), Buffer.from(digest(deviceCode)))) return { status: "expired", token: null, user: null };
      if (row.expiresAt <= now() && row.status === "pending") {
        await db.update(cliAuthChallenges).set({ status: "expired" }).where(eq(cliAuthChallenges.id, row.id));
        return { status: "expired", token: null, user: null };
      }
      if (row.status !== "approved") return { status: row.status, token: null, user: null };
      const collected = await db
        .update(cliAuthChallenges)
        .set({ status: "collected", collectedAt: now() })
        .where(and(eq(cliAuthChallenges.id, row.id), eq(cliAuthChallenges.status, "approved")))
        .returning({ id: cliAuthChallenges.id });
      if (collected.length === 0) return { status: "collected", token: null, user: null };
      const token = pendingCliTokens.get(row.id) ?? null;
      pendingCliTokens.delete(row.id);
      const [user] = row.userId ? await db.select().from(users).where(eq(users.id, row.userId)).limit(1) : [];
      return { status: "approved", token, user: user ? toUser(user) : null };
    },
  };

  async function liveInvite(token: string): Promise<typeof invites.$inferSelect> {
    const [row] = await db.select().from(invites).where(eq(invites.tokenHash, digest(token))).limit(1);
    if (!row) throw new NotFoundError("Invitation not found");
    if (row.revokedAt) throw gone("This invitation was withdrawn");
    if (row.acceptedAt) throw gone("This invitation has already been used");
    if (row.expiresAt <= now()) throw gone("This invitation has expired");
    return row;
  }

  function code(length: number): string {
    return Array.from({ length }, () => USER_CODE_ALPHABET[randomInt(USER_CODE_ALPHABET.length)]).join("");
  }
}

/**
 * The approved session's plaintext, held in memory between approval and collection.
 *
 * Deliberately not a column. A terminal collects within seconds of a person clicking approve, and a plaintext
 * session token at rest in the database would be the one credential in this schema that is not a digest. If
 * the server restarts in that window the CLI is told to try again, which is the right trade.
 */
const pendingCliTokens = new Map<string, string>();

/** A hash of a value nobody knows, so a sign-in for a non-existent address costs the same as a real one. */
const DUMMY_HASH = "scrypt$32768$8$1$ZHVtbXktc2FsdC1mb3ItdGltaW5n$ZHVtbXktaGFzaC1uZXZlci1tYXRjaGVz";

function toInvite(row: typeof invites.$inferSelect): Invite {
  return {
    id: row.id,
    companyId: row.companyId,
    type: row.type,
    email: row.email,
    role: row.role,
    expiresAt: row.expiresAt.toISOString(),
    acceptedAt: row.acceptedAt?.toISOString() ?? null,
    acceptedByUserId: row.acceptedByUserId,
    revokedAt: row.revokedAt?.toISOString() ?? null,
    createdByUserId: row.createdByUserId,
    createdAt: row.createdAt.toISOString(),
  };
}

function toBoardKey(row: typeof boardApiKeys.$inferSelect): BoardApiKey {
  return {
    id: row.id,
    name: row.name,
    companyId: row.companyId,
    lastFour: row.lastFour,
    lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
    revokedAt: row.revokedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}
