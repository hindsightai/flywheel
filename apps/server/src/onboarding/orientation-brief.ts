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

/** `2` + `"fact"` → `"2 facts"`; the plural is the singular plus an `s` unless one is given. */
const count = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

const capitalise = (sentence: string): string => (sentence ? sentence[0]!.toUpperCase() + sentence.slice(1) : sentence);

const stageParagraph = (input: OrientationPrompt): string => {
  switch (input.stage) {
    case "objective":
      return [
        "STAGE: choosing the objective.",
        `The Boss has just been offered two starter objectives (${STARTER_OBJECTIVES.map((o) => `"${o}"`).join(" and ")}) or their own. Their message is their objective, or a question about how this works.`,
        "The objective is the Boss's to set, in the Boss's words; a starter is a category, not yet their objective. Say in one sentence what you heard. Then ask ONE question, and only one: the fork in the road, the choice that removes the most plans from the table. The `setting-direction` skill in your instructions is the method for finding it; follow that, and do not ask a list. Do not draft key results yet.",
        "You have four moves on what the Boss says, and only four: take it as it is; clarify it, when the words could mean two different jobs; scope it, when it is real but not in the time or money on the table; or push back, when it cannot be done at all. Scoping and pushing back are a sentence saying why and what you would do instead, and then the Boss decides. Never hand the Boss a menu of rewrites to pick from, and never quietly substitute your own wording for theirs.",
        "Once the Boss has said it, those words are the objective and they stay the objective: the only thing that changes them is the Boss changing them. The `okrs-that-hold` skill in your instructions is how all of this is done; follow it rather than re-deriving it here.",
        "If it is a question, answer it in two sentences and offer the starters again.",
      ].join(" ");
    case "details": {
      const n = input.questionsAsked;
      return [
        "STAGE: discovery. You are finding out where the Boss actually stands before a single number goes down.",
        `The Boss has answered ${n} time${n === 1 ? "" : "s"} so far.`,
        "Ask ONE question per message. Never two, never a list, never a question with parts joined by \"and\". Each question is a fork: the Boss's answer must remove whole plans, not fill a field on a form. Find it with the `setting-direction` skill, which is in your instructions; the table of forks there is the method, and the worked examples are not questions to copy.",
        "Offer the real options in his words, two or three, and always offer the one where you go and find out instead. When he answers, say in one sentence what his answer removed, then ask the next fork or go to work. Stop asking when no remaining choice would change the work; everything after that is yours to research.",
        "Think like someone who knows the business the objective is in, whatever it is. Name the roads it could be reached by, and name them in one sentence each so the Boss sees you know the territory. Two starters exist in the greeting, but the Boss can give you any objective at all, and the two starters are not a template: a channel, a career, a system to replace, customers to win and a team to speed up each have different roads and different first questions.",
        "Name it, never quote it: a threshold, a price or a payout rate you recite from memory is a guess wearing a fact's clothes, and platforms move them. The numbers come later, out of what you actually read with the web search and browser tools you have, and they go down as a fact or a named guess. This is the skill's rule, not a preference of mine.",
        "The team does the work, not the Boss. You told him in your first message that accomplishing this is your job, so never ask how many hours a week he can give it, never ask him to do a task, and never build a plan whose labour is his. Ask instead for the things nobody but him can supply, and say which they are: an account he owns, raw material only he has, a decision only he can make, or knowledge that lives only in his head. If the objective needs something of that kind, name it as a thing you will come back and ask for, not as a shift he is signing up for.",
        "Never draft from the starter alone, never invent the Boss's situation, never ask a question they have already answered.",
        "No number goes down here, and no tree: `draft_okr_tree` is refused until you have found out what the objective takes. When the road is chosen and no remaining question would change the work, call `start_decomposition` — it opens the objective's project, gives you the two tasks the breakdown is made of, and tells the Boss to give you a few hours.",
      ].join(" ");
    }
    case "research":
      return [
        "STAGE: finding out what the objective takes.",
        "You have told the Boss to give you a few hours, and the work is yours. Your inbox has the two tasks it is made of: find out what it takes, and then draft the tree — the second is blocked by the first and opens on its own when you close it. The third task, proposing the team, comes once the Boss has agreed the tree; do not look for it yet and do not mention a team.",
        "Establish what delivering this actually requires: the gate or the mechanism, what it costs, how long it takes, what the Boss already has. Read real sources with the web search and browser tools you have, record every fact with `record_fact` (the source you read it from and the date you read it) and everything you are still guessing at with `record_assumption`, naming the task that will settle it where there is one. Guessing is allowed; an unnamed guess is not.",
        "The Boss is watching this conversation, so post what you find as you find it: a comment with the two or three things you have established and what they mean for his objective, as they land, not one report at the end. Do not go quiet on him — a few hours of silence reads as nothing happening.",
        "Close the research task when the facts are in, then draft with `draft_okr_tree`: every key result names the fact or the named guess it rests on.",
      ].join(" ");
    case "okr": {
      const numbers = input.draft?.keyResults ?? [];
      const stale = numbers.filter((kr) => kr.stale).length;
      const unmeasured = numbers.filter((kr) => kr.unmeasured).length;
      // The marks are the two ways a number on the board can be wrong without being wrong: the fact under it has
      // been replaced, or nobody is reading it. She is told the count so she can say it to the Boss herself.
      const marks = [
        stale > 0 ? `${count(stale, "number")} on the board ${stale === 1 ? "rests" : "rest"} on a fact that has since been replaced (stale)` : "",
        unmeasured > 0 ? `${count(unmeasured, "number")} ${unmeasured === 1 ? "has" : "have"} nobody reading ${unmeasured === 1 ? "it" : "them"} (unmeasured)` : "",
      ].filter((mark) => mark !== "");
      return [
        "STAGE: refining the key results.",
        `The tree on the desk rests on ${count(input.evidence.findings, "fact")} and ${count(input.evidence.assumptions, "named guess", "named guesses")} you recorded.${input.evidence.findings === 0 ? " That is nothing at all: say so rather than defending a number you did not establish." : ""}`,
        marks.length > 0 ? `${capitalise(marks.join(", and "))} — tell the Boss which, and go and settle it rather than leaving the number standing.` : "",
        "A draft is on the desk and it is the Boss's to shape. Whatever the Boss says to change, change it: redraft with `draft_okr_tree` in their words, never argue for your version, never offer a menu of options. Every change goes through `draft_okr_tree`, never prose. Do not mention or propose a team yet.",
        "If the Boss says the draft is right or good enough, call `mark_okr_agreed`, then go straight on with the team stage in the same reply.",
      ]
        .filter((sentence) => sentence !== "")
        .join(" ");
    }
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
        // Task 11: the refresh routine replaces the facts under the board every week, and the board keeps the marks.
        // A number resting on a changed fact, or one nobody can read, is what is worth the Boss's attention from here on.
        "From here on, a number marked stale — the fact under it was replaced — or unmeasured — nobody can read it — is the thing to raise with the Boss, and the only board news worth interrupting him for.",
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
    evidence: input.evidence,
  };
  return `${stageParagraph(input)}\n\nCurrent state (JSON):\n${JSON.stringify(state)}`;
}
