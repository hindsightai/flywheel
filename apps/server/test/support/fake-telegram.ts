import { TelegramApiError, type TelegramBot, type TelegramClient } from "../../src/services/telegram";

/**
 * Telegram, answered in-process.
 *
 * The record a test asserts on is `webhooks`: Telegram's install is "point the bot at a URL with a secret", so the
 * URL it was given and the secret it was given back are the install. Two things are worth checking there and both
 * are — that the URL carries no bot token, and that the secret is one the inbound door will actually accept.
 */
export function createFakeTelegram() {
  const sent: Array<{ chatId: string; text: string; messageThreadId: number | undefined; replyToMessageId: number | undefined; botToken: string }> = [];
  const webhooks: Array<{ botToken: string; url: string; secretToken: string; allowedUpdates: readonly string[] }> = [];
  const describedBots: Array<{ botToken: string }> = [];
  let bot: TelegramBot = { id: 77001, username: "acme_bot" };
  let describeFailure = false;
  let webhookFailure = false;
  let sendFailure: string | null = null;
  let nextId = 9001;

  const client: TelegramClient = {
    async describeBot({ botToken }) {
      describedBots.push({ botToken });
      if (describeFailure) throw new TelegramApiError("401");
      return bot;
    },
    async registerWebhook(input) {
      webhooks.push(input);
      if (webhookFailure) throw new TelegramApiError("400");
    },
    async sendMessage({ botToken, chatId, text, messageThreadId, replyToMessageId }) {
      sent.push({ chatId, text, messageThreadId, replyToMessageId, botToken });
      if (sendFailure) throw new TelegramApiError(sendFailure);
      return { messageId: nextId++ };
    },
  };

  return {
    client,
    /** Every `sendMessage` this channel made, in order. The outbound half of a conversation. */
    sent,
    /** Every `setWebhook`. The secret in the last one is what an inbound request has to hand back. */
    webhooks,
    describedBots,
    /** The secret the install registered, which is what a test signs its updates with. */
    get webhookSecret(): string {
      const last = webhooks[webhooks.length - 1];
      if (!last) throw new Error("no telegram webhook has been registered");
      return last.secretToken;
    },
    botIs(next: Partial<TelegramBot>) {
      bot = { ...bot, ...next };
    },
    /** Make `getMe` refuse, which is how an install with a wrong token fails. */
    failDescribe(fails: boolean) {
      describeFailure = fails;
    },
    /** Make `setWebhook` refuse, which is how an install fails after the token was accepted. */
    failWebhook(fails: boolean) {
      webhookFailure = fails;
    },
    /** Make the next send fail with a Telegram error code ("401" is a revoked token). */
    failSends(code: string | null) {
      sendFailure = code;
    },
    reset() {
      sent.length = 0;
      webhooks.length = 0;
      describedBots.length = 0;
      bot = { id: 77001, username: "acme_bot" };
      describeFailure = false;
      webhookFailure = false;
      sendFailure = null;
      nextId = 9001;
    },
  };
}

export type FakeTelegram = ReturnType<typeof createFakeTelegram>;
