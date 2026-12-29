export interface AgentMcpEnv {
  lookback?: boolean;
  assignmentDelivery?: boolean;
  apiUrl: string;
  apiKey: string;
  companyId: string;
  agentId: string;
  runId: string | null;
  taskId: string | null;
  /** The claims the agent holds, from `FLYWHEEL_AGENT_CLAIMS`. Null when the run sent none: then every tool is offered. */
  claims?: readonly string[] | null;
}
/** The adapters set these on the child (Task 9 executor env), under the product prefix. */
export function readEnv(source: NodeJS.ProcessEnv = process.env): AgentMcpEnv {
  const need = (k: string) => {
    const v = source[k];
    if (!v) throw new Error(`${k} is required`);
    return v;
  };
  return { ...(source.FLYWHEEL_LOOKBACK_RUN === "1" && { lookback: true }), ...(source.FLYWHEEL_DELIVERY_RUN==="1" ? {assignmentDelivery:true} : {}), apiUrl: need("FLYWHEEL_API_URL").replace(/\/+$/, ""), apiKey: need("FLYWHEEL_API_KEY"), companyId: need("FLYWHEEL_COMPANY_ID"), agentId: need("FLYWHEEL_AGENT_ID"), runId: source.FLYWHEEL_RUN_ID ?? null, taskId: source.FLYWHEEL_TASK_ID ?? null, claims: source.FLYWHEEL_AGENT_CLAIMS === undefined ? null : source.FLYWHEEL_AGENT_CLAIMS.split(",").filter(Boolean) };
}
