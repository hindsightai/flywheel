import { ORGANIZATION_MISSION_DOCUMENT, PLAN_MAX_CHARS } from "@hindsight-os/shared";
import type { PromptInput } from "./types";
import { hasText, missionBody } from "./safe-text";

/** The line that ends a plan the prompt had to cut. */
export const PLAN_CUT_NOTE = `(The prompt shows the first ${PLAN_MAX_CHARS.toLocaleString("en-US")} characters of the plan.)`;

/** The mission section of the organization. A team lead wrote it, so it is not quoted. It has the same safety as the plan. */
export function missionSection(input: PromptInput): string[] {
  const mission = input.organizationMission;
  // A mission with only empty headings, such as the organization's first template, gets no section.
  const body = mission && hasText(mission.body) ? missionBody(mission.body) : "";
  if (body.length === 0) return [];
  return ["", `## ${ORGANIZATION_MISSION_DOCUMENT.title}`, "- A team lead may change this text.", "", body, ""];
}

/** The Plan section. The team lead wrote the plan, so it is not quoted. The team follows it unless a rule says otherwise. */
export function planSection(input: PromptInput): string[] {
  const p = input.plan;
  if (!p) return [];
  const body = hasText(p.body) ? missionBody(p.body, { cutNote: PLAN_CUT_NOTE, maxChars: PLAN_MAX_CHARS }) : "";
  // The lead sees the section even for an empty plan, because writing it is the lead's first duty.
  if (body.length === 0 && !p.byLead) return [];
  const owner = p.byLead ? `- You lead ${JSON.stringify(p.functionName)}. businessFunctionId ${p.businessFunctionId}.` : `- The lead of ${JSON.stringify(p.functionName)} owns the plan.`;
  return ["", "## Plan", owner, p.acceptedAt ? `- Plan: accepted on ${p.acceptedAt}.` : "- Plan: not accepted.", "", body.length > 0 ? body : "The plan has no text yet.", ""];
}
