import { newId, type Database, type Executor } from "@hindsight-os/db";
import { CLAIMS, type AgentApiKey, type AgentApiKeyIssued } from "@hindsight-os/shared";
import { generateAgentKey } from "../auth/agent-keys";
import { NotFoundError } from "../errors";
import { findAgent } from "../repos/agents";
import { insertAgentApiKey, listAgentApiKeys, revokeAgentApiKey, toAgentApiKey } from "../repos/agent-api-keys";

/** Every claim the tool catalog declares (packages/shared/src/domain/claims.ts); P3 narrows per key. */
export const DEFAULT_AGENT_CLAIMS = [...CLAIMS] as const;

export function createAgentKeyService(deps: { db: Database }) {
  const { db } = deps;
  return {
    /** Inside the hire transaction: the plaintext is returned to the caller and never stored. */
    async issue(tx: Executor, companyId: string, agentId: string, name: string, purpose: "standing" | "run" = "standing"): Promise<AgentApiKeyIssued> {
      const generated = generateAgentKey();
      const row = await insertAgentApiKey(tx, { id: newId(), companyId, agentId, name, purpose, keyPrefix: generated.prefix, keyHash: generated.hash, claims: [...DEFAULT_AGENT_CLAIMS] });
      return { ...toAgentApiKey(row), token: generated.token };
    },
    async issueForAgent(companyId: string, agentId: string, name: string, purpose: "standing" | "run" = "standing"): Promise<AgentApiKeyIssued> {
      if (!(await findAgent(db, companyId, agentId))) throw new NotFoundError("Agent not found", { companyId, agentId });
      return db.transaction((tx) => this.issue(tx, companyId, agentId, name, purpose));
    },
    /** Standing keys only: the per-run keys the executor mints are never listed. */
    async list(companyId: string, agentId: string): Promise<AgentApiKey[]> {
      if (!(await findAgent(db, companyId, agentId))) throw new NotFoundError("Agent not found", { companyId, agentId });
      return (await listAgentApiKeys(db, companyId, agentId)).filter((row) => row.purpose === "standing").map(toAgentApiKey);
    },
    async revoke(companyId: string, agentId: string, id: string): Promise<void> {
      if (!(await revokeAgentApiKey(db, companyId, agentId, id))) throw new NotFoundError("API key not found or already revoked", { companyId, agentId, keyId: id });
    },
  };
}
export type AgentKeyService = ReturnType<typeof createAgentKeyService>;
