import { AgentMailApiError, type AgentMailClient, type AgentMailInbox, type AgentMailWebhook } from "../../src/services/agentmail";

/** The webhook secret the fake provider hands back. Base64, because the Svix scheme signs with its decoded bytes. */
export const FAKE_AGENTMAIL_WEBHOOK_SECRET = `whsec_${Buffer.from("a-webhook-secret-only-agentmail-and-we-know").toString("base64")}`;

/**
 * AgentMail, answered in-process.
 *
 * Stands in for a mail provider the way `createFakeSlack` stands in for a workspace: nothing leaves this process,
 * and the record of what the provider was asked to do is the thing a test asserts on. `replies` is the outbound
 * half of a conversation, and the headers on each one are what a person would actually see in their client.
 */
export function createFakeAgentMail() {
  const replies: Array<{ inboxId: string; replyToMessageId: string; from: string; replyTo: string; text: string; authorization: string }> = [];
  const inspections: Array<{ authorization: string }> = [];
  const inboxes: Array<{ address: string; displayName: string }> = [];
  const webhooks: Array<{ inboxId: string; url: string }> = [];
  let nextMessage = 1;
  let replyFailure: { status: number; code: string } | null = null;
  let installFailure: { status: number; code: string } | null = null;
  let webhookSecret = FAKE_AGENTMAIL_WEBHOOK_SECRET;

  const client: AgentMailClient = {
    async inspectKey({ authorization }) {
      inspections.push({ authorization });
      if (installFailure) throw new AgentMailApiError(installFailure.status, installFailure.code);
      return { organizationId: "org_acme" };
    },
    async ensureInbox({ address, displayName }): Promise<AgentMailInbox> {
      inboxes.push({ address, displayName });
      if (installFailure) throw new AgentMailApiError(installFailure.status, installFailure.code);
      return { inboxId: address, address, displayName, organizationId: "org_acme" };
    },
    async createWebhook({ inboxId, url }): Promise<AgentMailWebhook> {
      webhooks.push({ inboxId, url });
      if (installFailure) throw new AgentMailApiError(installFailure.status, installFailure.code);
      return { webhookId: "wh_1", secret: webhookSecret };
    },
    async reply({ authorization, inboxId, replyToMessageId, from, replyTo, text }) {
      replies.push({ inboxId, replyToMessageId, from, replyTo, text, authorization });
      if (replyFailure) throw new AgentMailApiError(replyFailure.status, replyFailure.code);
      return { messageId: `msg_out_${nextMessage++}`, threadId: "thr_1" };
    },
  };

  return {
    client,
    /** Every reply this channel sent, in order. `from` and `replyTo` carry the address a reply comes back to. */
    replies,
    inspections,
    inboxes,
    webhooks,
    /** The secret the provider will hand back from `createWebhook`, so a test can sign with the same bytes. */
    webhookSecretIs(next: string) {
      webhookSecret = next;
    },
    /** Make the next reply fail the way a refused key does (401), or any other provider status. */
    failReplies(failure: { status: number; code: string } | null) {
      replyFailure = failure;
    },
    /** Make the install fail, so a test can prove a half-finished install leaves a door that reads nothing. */
    failInstall(failure: { status: number; code: string } | null) {
      installFailure = failure;
    },
    reset() {
      replies.length = 0;
      inspections.length = 0;
      inboxes.length = 0;
      webhooks.length = 0;
      nextMessage = 1;
      replyFailure = null;
      installFailure = null;
      webhookSecret = FAKE_AGENTMAIL_WEBHOOK_SECRET;
    },
  };
}

export type FakeAgentMail = ReturnType<typeof createFakeAgentMail>;
