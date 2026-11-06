export interface AgentMcpEnv {
  apiUrl: string;
  apiKey: string;
  companyId: string;
  agentId: string;
  runId: string | null;
  taskId: string | null;
  /** The claims the agent holds, from `HOS_AGENT_CLAIMS`. Null when the run sent none: then every tool is offered. */
  claims?: readonly string[] | null;
  /** True when the run says the agent can change code, from `HOS_AGENT_CODE_ACCESS`. */
  codeAccess?: boolean;
}
/** The adapters set these on the child (Task 9 executor env), under the product prefix. */
export function readEnv(source: NodeJS.ProcessEnv = process.env): AgentMcpEnv {
  const need = (k: string) => {
    const v = source[k];
    if (!v) throw new Error(`${k} is required`);
    return v;
  };
  return { apiUrl: need("HOS_API_URL").replace(/\/+$/, ""), apiKey: need("HOS_API_KEY"), companyId: need("HOS_COMPANY_ID"), agentId: need("HOS_AGENT_ID"), runId: source.HOS_RUN_ID ?? null, taskId: source.HOS_TASK_ID ?? null, claims: source.HOS_AGENT_CLAIMS === undefined ? null : source.HOS_AGENT_CLAIMS.split(",").filter(Boolean), codeAccess: source.HOS_AGENT_CODE_ACCESS === "1" };
}
