import { ORGANIZATION_MISSION_DOCUMENT, PLAN_MAX_CHARS } from "@hindsight-os/shared";
import type { PromptInput } from "./input";
import { hasText, missionBody } from "./safe-text";

/** Part 9: the line the Plan section opens with, for the lead of the function. */
export const PLAN_LEAD = (functionName: string) =>
  `You lead ${functionName}, so you own the plan. Keep it current. Revise it when the person tells you something new, or when the numbers show that a process works or fails. Follow the skill changing-the-plan.`;

/** The line the Plan section opens with, for every other agent of the team. */
export const PLAN_LEAD_OTHERS = (functionName: string) => `The lead of ${functionName} owns this.`;

/** The line for every agent while the plan is not accepted. */
export const PLAN_NOT_ACCEPTED = "The plan is not accepted yet. The rules decide whether a person accepts the plan. While a rule holds the plan, nobody is hired before the plan is accepted.";

/** The line for the lead once the plan is accepted. */
export const PLAN_ACCEPTED = "The plan is accepted. A revision needs no approval. Give the reason for each one.";

/** What the lead reads when the person accepts the plan. */
export const PLAN_OPENS_THE_WORK = "The person accepted the plan. Open the work now. Hire each agent the plan lists under Agents to hire, with hire_agent: write its charter for this job, and give the reason. Give the roleKey of the role that fits the job. Then file the first task of each process that needs no other result with create_task. File the rest when the results come back. Write each task for its subject: what to find out, from which sources, and which inputs to use. When new research or a new reading comes back, read your open work against it. Stop the work it does not support, and say why.";

/** Task 2.8: every agent owns its charter, and changes it with a reason. */
export const CHARTER_OWNED = "Your charter is yours. When you learn a better way to do your part, change it and give the reason.";

/** Part 4: the line after the plan body, for every agent. Initiative names the number it moves. */
export const MISSION_INITIATIVE = "When you start work nobody asked for, name the number it moves with moves on create_task.";

const MISSION_INITIATIVE_HTTP = "When you start work nobody asked for, name the number it moves with moves on POST /api/v1/agents/me/tasks.";

/** The line the organization's mission section opens with. */
export const ORGANIZATION_MISSION_LEAD = "Every team works toward this. A team lead may change it, with the reason.";

/** The line that ends a plan the prompt had to cut. */
export const PLAN_CUT_NOTE = "(The rest of the plan is cut. Shorten it.)";

/** The mission section of the organization. */
export function missionSection(input: PromptInput): string[] {
  const lines: string[] = [];
  // After the rules and before the team's plan. A team lead wrote it, so it is not quoted. It has the same safety as the plan.
  // A mission with only empty headings, such as the organization's first template, gets no section.
  const organizationMission = input.organizationMission && hasText(input.organizationMission.body) ? missionBody(input.organizationMission.body) : "";
  if (input.organizationMission && organizationMission.length > 0) {
    lines.push("", `## ${ORGANIZATION_MISSION_DOCUMENT.title}`, ORGANIZATION_MISSION_LEAD, "", organizationMission, "");
    if (input.organizationMission.byLead) {
      const how = input.tools === "mcp" ? "call upsert_document" : "POST /api/v1/agents/me/documents";
      lines.push(`To change it, ${how} with ownerKind "company", key "${ORGANIZATION_MISSION_DOCUMENT.key}" and title ${JSON.stringify(ORGANIZATION_MISSION_DOCUMENT.title)}.`, "Send the whole new body. Put the reason in the summary.");
    } else lines.push("Tell your lead what should change.");
  }
  return lines;
}

/** The Plan section. `planShown` and `initiative` go back, because the business function section reads them. */
export function planSection(input: PromptInput): { lines: string[]; planShown: boolean; initiative: string } {
  const lines: string[] = [];
  // Part 9: after the rules, and unquoted. The team lead wrote it, and the team follows it unless a rule says otherwise.
  const plan = input.plan && hasText(input.plan.body) ? missionBody(input.plan.body, { cutNote: PLAN_CUT_NOTE, maxChars: PLAN_MAX_CHARS }) : "";
  const initiative = input.tools === "mcp" ? MISSION_INITIATIVE : MISSION_INITIATIVE_HTTP;
  const planShown = Boolean(input.plan && plan.length > 0);
  // The lead sees the section even for an empty plan, because writing it is the lead's first duty.
  if (input.plan && (planShown || input.plan.byLead)) {
    const p = input.plan;
    lines.push("", "## Plan", p.byLead ? PLAN_LEAD(p.functionName) : PLAN_LEAD_OTHERS(p.functionName), "", planShown ? plan : "The plan has no text yet.", "");
    if (planShown) lines.push(initiative);
    // An agent that reads outside text could be steered into rewriting the whole team's instructions. So only the lead writes it.
    if (p.byLead) {
      // Part F: the plan has no fixed headings. The skill writing-the-first-plan teaches what the plan answers.
      const write = input.tools === "mcp" ? "write_plan" : "POST /api/v1/agents/me/plan";
      lines.push(`Change the plan with ${write}: businessFunctionId ${p.businessFunctionId}. Send the whole body each time. Give the reason.`);
      if (p.accepted) lines.push(PLAN_ACCEPTED);
      else {
        const ask = input.tools === "mcp" ? "request_plan_approval" : "POST /api/v1/agents/me/plan/approval";
        lines.push(PLAN_NOT_ACCEPTED);
        if (p.onPlanTask) lines.push(`When the plan is complete, ask to accept it with ${ask} and businessFunctionId ${p.businessFunctionId}.`);
      }
    } else {
      if (!p.accepted) lines.push(PLAN_NOT_ACCEPTED);
      lines.push(`Tell the lead of ${p.functionName} what should change.`);
    }
  }
  return { lines, planShown, initiative };
}
