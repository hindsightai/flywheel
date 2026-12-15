import { SlackApiError, type SlackClient, type SlackInstallation } from "../../src/services/slack";

/**
 * Slack, answered in-process.
 *
 * Stands in for a workspace the way `createFakeMcp` stands in for a tool server: nothing leaves this process, and
 * the record of what Slack was asked to do is the thing a test asserts on. A channel is only interesting when
 * somebody is on the other side of it, and this is that somebody.
 */
export function createFakeSlack() {
  const posted: Array<{ channel: string; text: string; threadTs: string | undefined; authorization: string }> = [];
  const accepted = new Map<string, { channel: string; ts: string }>();
  const updates: Array<{ channel: string; ts: string; text: string }> = [];
  const installs: Array<{ clientId: string; code: string; redirectUri: string; clientSecret: string }> = [];
  const described: Array<{ userId: string; authorization: string }> = [];
  let installation: SlackInstallation = { botToken: "xoxb-fake-bot-token", botUserId: "U_BOT", teamId: "T_WORKSPACE", teamName: "Acme", appId: "A1", authedUserId: "U_INSTALLER" };
  let profiles = new Map<string, { displayName: string | null; handle: string | null; isBot: boolean; activeWorkspaceIds: string[] }>();
  let postFailure: string | null = null;
  let describeFailure: string | null = null;
  let nextTs = 1;

  const client: SlackClient = {
    async completeInstall(input) {
      installs.push(input);
      return installation;
    },
    async postMessage({ authorization, channel, text, threadTs, clientMessageId }) {
      posted.push({ channel, text, threadTs, authorization });
      if (postFailure) throw new SlackApiError(postFailure);
      const receipt = { channel, ts: `17000000.${String(nextTs++).padStart(6, "0")}` };
      if (clientMessageId) accepted.set(clientMessageId, receipt);
      return receipt;
    },
    async openDirectMessage({ userId }) { return `D_${userId}`; },
    async updateMessage({ channel, ts, text }) { updates.push({ channel, ts, text }); },
    async findPostedMessage({ channel, clientMessageId }) {
      const receipt = accepted.get(clientMessageId);
      return receipt?.channel === channel ? receipt : null;
    },
    async describeUser({ authorization, userId }) {
      described.push({ userId, authorization });
      if (describeFailure) throw new SlackApiError(describeFailure);
      return profiles.get(userId) ?? { displayName: null, handle: null, isBot: false, activeWorkspaceIds: [installation.teamId] };
    },
  };

  return {
    client,
    /** Every `chat.postMessage` this channel made, in order. The outbound half of a conversation. */
    posted,
    updates,
    installs,
    described,
    /** What `oauth.v2.access` will answer with. */
    installWith(next: Partial<SlackInstallation>) {
      installation = { ...installation, ...next };
    },
    /** Who a Slack user id is, as far as Slack is concerned. Everything here is Slack's claim, which is the point. */
    whoIs(userId: string, profile: { displayName?: string | null; handle?: string | null; isBot?: boolean; activeWorkspaceIds?: string[] }) {
      profiles.set(userId, { displayName: profile.displayName ?? null, handle: profile.handle ?? null, isBot: profile.isBot ?? false, activeWorkspaceIds: profile.activeWorkspaceIds ?? [installation.teamId] });
    },
    /** Make the next post fail with a Slack error code (`invalid_auth`, say). */
    failPosts(code: string | null) {
      postFailure = code;
    },
    failDescribe(code: string | null) {
      describeFailure = code;
    },
    reset() {
      posted.length = 0;
      updates.length = 0;
      accepted.clear();
      installs.length = 0;
      described.length = 0;
      profiles = new Map();
      postFailure = null;
      describeFailure = null;
      nextTs = 1;
      installation = { botToken: "xoxb-fake-bot-token", botUserId: "U_BOT", teamId: "T_WORKSPACE", teamName: "Acme", appId: "A1", authedUserId: "U_INSTALLER" };
    },
  };
}

export type FakeSlack = ReturnType<typeof createFakeSlack>;
