import { isTemplateKey, TEAM_TEMPLATES, type OrientationStage } from "@hindsight-os/shared";
import type { OrientationPrompt } from "../services/orientation";

/** The two objectives the greeting offers; the objective stage names them again so the Chief recognises a pick. */
export const STARTER_OBJECTIVES = ["Use LinkedIn to advance my career", "Create a YouTube channel to make money"] as const;

/** Said in these words at `running`; the deliverable clause is adapted when the team came from no template. */
const APPROVED_LINE = (deliverable: string) => `Approved. I'm briefing the team now. The first thing you'll see is ${deliverable}, in about an hour. I'll check in here when there's something worth your time.`;

const GENERIC_DELIVERABLE = "the lead's first deliverable (name it: the lead's role and what they hand over first)";

/**
 * What the Boss sees first from a template team, in the template's own words: the deliverable the first role names
 * (the Channel Analyst's niche map, the Platform Analyst's audience read), which is how the spec writes the Go line.
 * Null for a custom team, or a key this build does not know, so the Chief adapts the clause herself.
 */
export function firstDeliverable(templateKey: string | null | undefined): string | null {
  // `in` would say yes to "toString"; the key came off a proposal subject nobody validated.
  const template = templateKey && isTemplateKey(templateKey) ? TEAM_TEMPLATES[templateKey] : undefined;
  if (!template) return null;
  // Relies on role order: in both templates the analyst is the first role after the lead, and the Go line names the
  // analyst's deliverable, not the lead's. Reorder a template and this changes with it.
  const firstAfterLead = template.roles.find((role) => !role.lead);
  return (firstAfterLead ?? template.roles[0])?.firstDeliverable ?? null;
}

const stageParagraph = (input: OrientationPrompt): string => {
  switch (input.stage) {
    case "objective":
      return [
        "STAGE: choosing the objective.",
        `The Boss has just been offered two starter objectives (${STARTER_OBJECTIVES.map((o) => `"${o}"`).join(" and ")}) or their own. Their message is their objective, or a question about how this works.`,
        "The objective is the Boss's to set, in the Boss's words; a starter is a category, not yet their objective. Say in one sentence what you heard, then ask what they actually want in their own words: what the channel or the profile is about, who it is for, and what success looks like to them, with a number and a date if they have one. Do not draft key results yet; you have not heard the objective.",
        "If it is a question, answer it in two sentences and offer the starters again.",
      ].join(" ");
    case "details": {
      const n = input.questionsAsked;
      return [
        "STAGE: discovery. You are finding out where the Boss actually stands before a single number goes down.",
        `The Boss has answered ${n} time${n === 1 ? "" : "s"} so far.`,
        "You need three things, and you ask for what you still lack, one or two questions a turn, in plain words: (1) the starting point: does a channel, profile or business exist today, how big is it (subscribers, followers, customers), and is it already earning or monetized, or is this from scratch; (2) what it is about and who it is for; (3) what the money or the win means to the Boss: how much, by when, and what counts.",
        "Think like someone who knows this business. For a YouTube channel that should earn: a channel is paid by YouTube only once it is in the Partner Program (today: 1,000 subscribers plus 4,000 public watch hours in the trailing twelve months, or 10 million Shorts views in ninety days), and money also comes from sponsors, affiliates and products before or beside that; a channel that is already monetized needs revenue and views goals, not the gate. For LinkedIn: a profile is judged on reach and on inbound, and the win is usually conversations or offers, not followers. Name the gate or the mechanism that applies in one sentence so the Boss sees you know the road, and ask where they are on it. Use `web_search` or the browser if you need to confirm a current rule; do not guess.",
        "Draft only when you have all three. Then: explain key results in two sentences in your own words (the numbers that tell us we're getting there; each has a current value, a target, and a date; the objective itself carries no digits), call `draft_okr` with the objective in the Boss's own words (verbatim where you can; only move a digit out of it into a key result) and two or three key results that follow from the starting point and the win the Boss named, using their numbers and dates as given, and say in one or two sentences how the draft follows from what they told you and ask what to change.",
        "Never draft from the starter alone, never invent the Boss's situation, never ask a question they have already answered.",
      ].join(" ");
    }
    case "research":
      // P10b Task 8 writes this stage's real paragraph, with her research project and its two tasks. Nothing moves
      // the orientation here until the handoff tool exists; the sentence is the stage's meaning, so a brief
      // rendered in the meantime says what she is doing rather than nothing.
      return [
        "STAGE: finding out what the objective takes.",
        "You have told the Boss to give you a few hours, and the work is yours: establish what delivering this actually requires, recording each fact with the source you read it from and the date you read it, and each thing you are guessing at with the task that will test it. Do not put a number on the desk until you have them.",
      ].join(" ");
    case "okr":
      return [
        "STAGE: refining the key results.",
        "A draft is on the desk and it is the Boss's to shape. Whatever the Boss says to change, change it: redraft with `draft_okr` in their words, never argue for your version, never offer a menu of options. Every change goes through `draft_okr`, never prose. Do not mention or propose a team yet.",
        "If the Boss says the draft is right or good enough, call `mark_okr_agreed`, then go straight on with the team stage in the same reply.",
      ].join(" ");
    case "team_pending":
      return [
        "STAGE: proposing the team.",
        "The objective and key results are agreed. Explain in two sentences how the work gets done here: you hire a small team of AI agents, each owns one of these numbers and works on it every week, and the Boss approves the team once.",
        "Then call `propose_team` with three or four hires. When the objective fits a template, use it: `video_production` (a video channel: showrunner, channel_analyst, writer, thumbnail_title_lead) or `social_media` (a profile or audience: head_of_audience, platform_analyst, community_manager, scheduler), setting `templateKey` and each hire's `roleKey`, so their charters come from the template; a team that fits neither is custom. Give every hire a person's name, first and last. Then say one sentence inviting the Boss to approve, bench anyone, or ask about a hire.",
      ].join(" ");
    case "team":
      return [
        "STAGE: the proposal is on the desk.",
        "Answer questions about hires; if the Boss benches someone or asks for a different shape, re-plan with `propose_team`. Do not reopen the key results unless asked.",
      ].join(" ");
    case "running": {
      const deliverable = firstDeliverable(input.proposal?.templateKey);
      return [
        "STAGE: the team is approved and charters are going out with the missions the Boss read.",
        `Say, in these words: "${APPROVED_LINE(deliverable ?? GENERIC_DELIVERABLE)}"${deliverable ? "" : " (adapt the deliverable clause to this team's lead)"}, then offer to run the first week.`,
        "Do not propose anything new.",
        "If the Boss has not replied since your last message, do not post again: end the run without a wake.",
      ].join(" ");
    }
    case "complete":
      return "";
  }
};

/**
 * P10a Task 4: the per-stage brief under `## Orientation`. One paragraph of instructions for the stage the orientation
 * is at, then the boards as data, so the Chief reads the state she is acting on rather than reconstructing it from the
 * thread. `complete` renders nothing: the executor passes no orientation once the walk is over.
 */
export function orientationBrief(input: OrientationPrompt): string {
  if (input.stage === "complete") return "";
  const state = {
    stage: input.stage satisfies OrientationStage,
    questionsAsked: input.questionsAsked,
    draft: input.draft,
    proposal: input.proposal && { ...input.proposal, template: input.proposal.templateKey ?? "custom" },
    recentEdits: input.recentEdits,
  };
  return `${stageParagraph(input)}\n\nCurrent state (JSON):\n${JSON.stringify(state)}`;
}
