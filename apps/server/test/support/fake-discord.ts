import { generateKeyPairSync, sign as signEd25519 } from "node:crypto";
import { DiscordApiError, type DiscordClient, type DiscordInstallation } from "../../src/services/discord";

/**
 * Discord, answered in-process.
 *
 * Stands in for a server the way `createFakeSlack` stands in for a workspace: nothing leaves this process, and the
 * record of what Discord was asked to do is the thing a test asserts on.
 *
 * It also owns a real Ed25519 keypair, because Discord's half of the inbound check is a real signature and there
 * is no way to test the real check with a fake one. The private half signs a request the way Discord would; the
 * public half is what an install hands over. A test that signs with `signRequest` is exercising the production
 * verification path, and a test that changes one byte of the body afterwards is exercising its failure.
 */
export function createFakeDiscord() {
  const posted: Array<{ channelId: string; content: string; replyToMessageId: string | undefined; authorization: string }> = [];
  const installs: Array<{ clientId: string; code: string; redirectUri: string; clientSecret: string }> = [];
  const describedBots: Array<{ authorization: string }> = [];
  let installation: DiscordInstallation = { guildId: "G_SERVER", guildName: "Acme Guild", authedUserId: "D_INSTALLER" };
  let bot = { id: "D_BOT", username: "acme-bot" };
  let postFailure: { status: number; code: string } | null = null;
  let describeFailure = false;
  let nextId = 1;

  // One pair per fake, generated once: Discord's application page prints the public half as 64 hex characters.
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const publicKeyHex = publicKey.export({ format: "der", type: "spki" }).subarray(-32).toString("hex");

  const client: DiscordClient = {
    async completeInstall(input) {
      installs.push(input);
      return installation;
    },
    async describeBot({ authorization }) {
      describedBots.push({ authorization });
      if (describeFailure) throw new DiscordApiError(401, "0");
      return bot;
    },
    async postMessage({ authorization, channelId, content, replyToMessageId }) {
      posted.push({ channelId, content, replyToMessageId, authorization });
      if (postFailure) throw new DiscordApiError(postFailure.status, postFailure.code);
      return { id: `D_MSG_${nextId++}` };
    },
  };

  return {
    client,
    /** What an install hands over as the application's public key. */
    publicKeyHex,
    /** Every message this channel posted, in order. The outbound half of a conversation. */
    posted,
    installs,
    describedBots,
    /**
     * Sign a body the way Discord does: over the timestamp and the bytes, concatenated, with the private half of
     * the pair above. Returns the two headers an inbound request carries.
     */
    signRequest(rawBody: string, at: Date = new Date()): { "x-signature-ed25519": string; "x-signature-timestamp": string } {
      const timestamp = String(Math.floor(at.getTime() / 1000));
      const signature = signEd25519(null, Buffer.concat([Buffer.from(timestamp, "utf8"), Buffer.from(rawBody, "utf8")]), privateKey).toString("hex");
      return { "x-signature-ed25519": signature, "x-signature-timestamp": timestamp };
    },
    /** What the code exchange will answer with. */
    installWith(next: Partial<DiscordInstallation>) {
      installation = { ...installation, ...next };
    },
    /** Who the bot token belongs to, as far as Discord is concerned. */
    botIs(next: { id?: string; username?: string }) {
      bot = { id: next.id ?? bot.id, username: next.username ?? bot.username };
    },
    /** Make `describeBot` refuse, which is how an install with a wrong bot token fails. */
    failDescribe(fails: boolean) {
      describeFailure = fails;
    },
    /** Make the next post fail with a status and a Discord code (401 is a refused token). */
    failPosts(failure: { status: number; code: string } | null) {
      postFailure = failure;
    },
    reset() {
      posted.length = 0;
      installs.length = 0;
      describedBots.length = 0;
      postFailure = null;
      describeFailure = false;
      nextId = 1;
      installation = { guildId: "G_SERVER", guildName: "Acme Guild", authedUserId: "D_INSTALLER" };
      bot = { id: "D_BOT", username: "acme-bot" };
    },
  };
}

export type FakeDiscord = ReturnType<typeof createFakeDiscord>;
