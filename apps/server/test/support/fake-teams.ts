import { createPublicKey, generateKeyPairSync, sign as signRsa, type KeyObject } from "node:crypto";
import { TeamsApiError, TEAMS_TOKEN_ISSUER, type TeamsClient, type TeamsKeyStore } from "../../src/services/teams";

const base64url = (value: Buffer | string): string => Buffer.from(value as never).toString("base64url");

/**
 * Microsoft, answered in-process.
 *
 * Two halves, because Microsoft's inbound proof and its outbound calls are genuinely unrelated. `client` is the
 * outbound half and stands in for the Bot Connector. `keys` is the inbound half: a real RSA keypair, served as a
 * key store exactly as `createTeamsKeyStore` serves Microsoft's published one, so `signToken` produces a token the
 * production verification path accepts and the production verification path is what the tests exercise.
 *
 * A fake that simply said "yes, this token is fine" would test nothing — the whole of a Teams channel's door is
 * that check — so the keypair is real and the signature is real.
 */
export function createFakeTeams() {
  const posted: Array<{ appId: string; serviceUrl: string; conversationId: string; text: string; replyToId: string | undefined }> = [];
  const signIns: Array<{ appId: string; tenantId: string }> = [];
  let signInFailure = false;
  let postFailure: number | null = null;
  let nextId = 1;

  const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  /**
   * A second pair nobody publishes, so a test can mint a token that is correct in every way except the one that
   * matters: same key id, same issuer, same audience, same clock, different signer.
   */
  const { privateKey: foreignKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const kid = "fake-microsoft-key";
  // Round-tripped through JWK rather than used directly, so what the door verifies against is the same kind of
  // object `createTeamsKeyStore` builds out of Microsoft's published document.
  const stored: KeyObject = createPublicKey({ key: publicKey.export({ format: "jwk" }) as never, format: "jwk" });

  const keys: TeamsKeyStore = {
    async find(requested) {
      return requested === kid ? stored : null;
    },
  };

  const client: TeamsClient = {
    async signIn({ appId, appPassword, tenantId }) {
      signIns.push({ appId, tenantId });
      if (signInFailure) throw new TeamsApiError(401);
      // The password is taken and not kept: nothing in a fake should hold a credential a test could assert on.
      void appPassword;
    },
    async postActivity({ appId, appPassword, serviceUrl, conversationId, text, replyToId }) {
      posted.push({ appId, serviceUrl, conversationId, text, replyToId });
      void appPassword;
      if (postFailure !== null) throw new TeamsApiError(postFailure);
      return { id: `A_MSG_${nextId++}` };
    },
  };

  return {
    client,
    keys,
    /** Every activity this channel posted, in order. The outbound half of a conversation. */
    posted,
    signIns,
    /**
     * A bearer token the way Microsoft mints one: RS256, the Bot Framework issuer, this bot as the audience, and
     * the service URL as a signed claim. `over` lets a test break exactly one of those and watch the door refuse.
     */
    signToken(input: { appId: string; serviceUrl?: string; signWith?: "microsoft" | "somebody-else"; over?: { iss?: string; aud?: string; exp?: number; alg?: string; kid?: string } }): string {
      const over = input.over ?? {};
      const header = { alg: over.alg ?? "RS256", kid: over.kid ?? kid, typ: "JWT" };
      const nowSeconds = Math.floor(Date.now() / 1000);
      const claims = {
        iss: over.iss ?? TEAMS_TOKEN_ISSUER,
        aud: over.aud ?? input.appId,
        serviceurl: input.serviceUrl ?? "https://smba.trafficmanager.botframework.com/emea/",
        iat: nowSeconds,
        nbf: nowSeconds - 10,
        exp: over.exp ?? nowSeconds + 600,
      };
      const signingInput = `${base64url(JSON.stringify(header))}.${base64url(JSON.stringify(claims))}`;
      const signature = signRsa("RSA-SHA256", Buffer.from(signingInput, "utf8"), input.signWith === "somebody-else" ? foreignKey : privateKey).toString("base64url");
      return `${signingInput}.${signature}`;
    },
    /** Make minting a connector token refuse, which is how an install with a wrong app password fails. */
    failSignIn(fails: boolean) {
      signInFailure = fails;
    },
    /** Make the next post fail with a status (401 is a refused app password). */
    failPosts(status: number | null) {
      postFailure = status;
    },
    reset() {
      posted.length = 0;
      signIns.length = 0;
      signInFailure = false;
      postFailure = null;
      nextId = 1;
    },
  };
}

export type FakeTeams = ReturnType<typeof createFakeTeams>;
