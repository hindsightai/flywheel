export interface AgentMcpEnv {
  apiUrl: string;
  apiKey: string;
  companyId: string;
  agentId: string;
  runId: string | null;
  taskId: string | null;
}
/** The adapters set these on the child (Task 9 executor env); the same names Paperclip's server uses, under the product prefix. */
export function readEnv(source: NodeJS.ProcessEnv = process.env): AgentMcpEnv {
  const need = (k: string) => {
    const v = source[k];
    if (!v) throw new Error(`${k} is required`);
    return v;
  };
  return { apiUrl: need("HOS_API_URL").replace(/\/+$/, ""), apiKey: need("HOS_API_KEY"), companyId: need("HOS_COMPANY_ID"), agentId: need("HOS_AGENT_ID"), runId: source.HOS_RUN_ID ?? null, taskId: source.HOS_TASK_ID ?? null };
}
