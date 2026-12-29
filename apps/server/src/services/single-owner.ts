import type { Solution } from "@hindsightai/shared";

/** An entry can start with one accountable owner unless setup still owes a blocking human action. */
export function supportsAssignmentDelivery(solution: Solution): boolean {
  const leads = solution.roles.filter(role => role.lead);
  return leads.length === 1 && leads[0]?.count === 1 && !solution.startingWork.jobs.some(job => job.blocks);
}
