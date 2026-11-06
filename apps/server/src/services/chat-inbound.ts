import { and, eq } from "drizzle-orm";
import { chatDeliveries, chatExternalPrincipals, chatIdentityLinks, newId, type Executor } from "@hindsight-os/db";
import type { ChatDeliveryOutcomeCode, ChatProvider } from "@hindsight-os/shared";

/**
 * The four writes every inbound door makes, shared by every provider that has one.
 *
 * These are here rather than duplicated per adapter because three of them are the identity decision, and the
 * instruction this product holds itself to is that there is *one* identity model for channels. A second copy of
 * "is this person anybody here" is a second place for the answer to drift, and the two would drift in the
 * direction that lets more people in — so an adapter gets to decide what a principal's external id is, and
 * nothing else about who they are.
 */

/** What a provider says about a speaker. Every field is the provider's claim, which is why none is required. */
export interface ChatPrincipalProfile {
  displayName: string | null;
  handle: string | null;
  isBot: boolean;
}

/**
 * The speaker, remembered.
 *
 * Upsert rather than insert, because the same person says many things and because two events arriving at once
 * would otherwise race on the unique index. Everything written here came out of a payload; the row is a record
 * of a claim, not a statement that the claim is true.
 */
export async function upsertPrincipal(
  tx: Executor,
  input: { companyId: string; provider: ChatProvider; providerAccountId: string; externalId: string; profile: ChatPrincipalProfile },
): Promise<string> {
  const now = new Date();
  const { profile } = input;
  const [row] = await tx
    .insert(chatExternalPrincipals)
    .values({
      id: newId(),
      companyId: input.companyId,
      provider: input.provider,
      providerAccountId: input.providerAccountId,
      externalId: input.externalId,
      kind: profile.isBot ? "bot" : "user",
      displayName: profile.displayName,
      handle: profile.handle,
      isBot: profile.isBot,
      lastSeenAt: now,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: [chatExternalPrincipals.companyId, chatExternalPrincipals.provider, chatExternalPrincipals.providerAccountId, chatExternalPrincipals.externalId],
      set: { displayName: profile.displayName, handle: profile.handle, isBot: profile.isBot, lastSeenAt: now, updatedAt: now },
    })
    .returning();
  if (!row) throw new Error("upsert into chat_external_principals returned no row");
  return row.id;
}

/**
 * Is this person anybody here?
 *
 * `linked` and nothing else. A `pending` link is a link somebody proposed and nobody confirmed, and a `revoked`
 * one keeps its user id so the history reads — treating either as linked would make a revocation cosmetic.
 *
 * And a link is attribution, never authority. The most it does is let a comment carry a user's name; nothing
 * downstream reads it as permission, and no provider's own evidence about a speaker reaches this function.
 */
export async function linkedUserId(tx: Executor, companyId: string, endpointId: string, principalId: string): Promise<string | null> {
  const [link] = await tx
    .select()
    .from(chatIdentityLinks)
    .where(and(eq(chatIdentityLinks.companyId, companyId), eq(chatIdentityLinks.endpointId, endpointId), eq(chatIdentityLinks.principalId, principalId), eq(chatIdentityLinks.status, "linked")));
  return link?.userId ?? null;
}

/**
 * True when a GitHub comment comes from a bot, or from this App. There are three tests because GitHub gives three chances
 * to be wrong: the sender of the event, the author of the comment, and the App's own bot login. The login is checked by
 * name because GitHub owns the login namespace, so no other account can take ours.
 */
export function isGithubBot(endpoint: { botExternalId: string | null }, author: { login: string; type: string | undefined; senderType?: string | undefined }): boolean {
  return author.senderType === "Bot" || author.type === "Bot" || (Boolean(endpoint.botExternalId) && author.login.toLowerCase() === endpoint.botExternalId!.toLowerCase());
}

/**
 * Who speaks on GitHub, and the user linked to that person. A GitHub login is an external principal, as a Slack user is. The
 * key is the numeric account id, because a person can change a login, and a link must not follow a name onto another account.
 */
export async function githubPersonOf(tx: Executor, endpoint: { id: string; companyId: string }, input: { providerAccountId: string; externalId: string; login: string }): Promise<{ principalId: string; userId: string | null }> {
  const principalId = await upsertPrincipal(tx, {
    companyId: endpoint.companyId,
    provider: "github",
    providerAccountId: input.providerAccountId,
    externalId: input.externalId,
    profile: { displayName: null, handle: input.login || null, isBot: false },
  });
  return { principalId, userId: await linkedUserId(tx, endpoint.companyId, endpoint.id, principalId) };
}

/** The delivery row, written before any decision is acted on, so a replay of this event finds it already here. */
export async function openDelivery(tx: Executor, companyId: string, endpointId: string, providerEventId: string): Promise<string | null> {
  const [row] = await tx
    .insert(chatDeliveries)
    .values({ id: newId(), companyId, endpointId, providerEventId, state: "received" })
    .onConflictDoNothing({ target: [chatDeliveries.endpointId, chatDeliveries.providerEventId] })
    .returning();
  return row?.id ?? null;
}

export async function closeDelivery(
  tx: Executor,
  deliveryId: string,
  state: "filtered" | "processed" | "failed",
  outcome: ChatDeliveryOutcomeCode,
  extra: { conversationId?: string; principalId?: string } = {},
): Promise<void> {
  await tx
    .update(chatDeliveries)
    .set({
      state,
      outcomeCode: outcome,
      processedAt: new Date(),
      updatedAt: new Date(),
      ...(extra.conversationId ? { conversationId: extra.conversationId } : {}),
      ...(extra.principalId ? { principalId: extra.principalId } : {}),
    })
    .where(eq(chatDeliveries.id, deliveryId));
}
