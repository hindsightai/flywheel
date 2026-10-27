import { isTemplateKey, TEAM_TEMPLATES, type OrientationStage } from "@hindsight-os/shared";
import type { OrientationPrompt } from "../services/orientation";

/**
 * The two objectives the greeting offers; the objective stage names them again so the Chief recognises a pick.
 *
 * They are examples for the Boss and not the shape of the product. They used to read "Use LinkedIn to advance my
 * career" and "Create a YouTube channel to make money", which is a consumer app to anybody evaluating this for a
 * team: the first thing a buyer sees decided what kind of product they thought they were looking at. The first
 * is the job the Boss actually gave a company on the walk of 2026-10-26, and takes a custom team; the second is
 * still a channel, so the `video_production` template still has a way in.
 */
export const STARTER_OBJECTIVES = ["Win more deals against our closest competitor", "Build a video channel that brings us customers"] as const;

/**
 * Said in these words at `running`; the deliverable clause is adapted when the team came from no template.
 *
 * It used to end "in about an hour. I'll check in here when there's something worth your time." The team is
 * hired and running by the time the Boss reads it, so the product's own script sent him away from the one
 * screen where his company was working. It names what is starting and points at it.
 */
const APPROVED_LINE = (deliverable: string) => `They're hired and starting now. ${deliverable} is the first thing they'll hand you. Watch them work below, and I'll say something here the moment there's news.`;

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
        "STAGE: the Boss is choosing the objective.",
        `The Boss saw two starter objectives (${STARTER_OBJECTIVES.map((o) => `"${o}"`).join(" and ")}). His message is his objective, or a question about how this works.`,
        "The objective is his, in his words. A starter is a category, not an objective yet.",
        "Say in one sentence what you heard. Then ask ONE question. Ask nothing else.",
        "The question is a first real choice: the choice that removes the most plans. The `narrowing-the-objective` skill is the method. Follow it. Do not send a list of questions.",
        "Do not write key results yet.",
        "You have four moves on his words, and only four. Take them as they are. Clarify them, when they could mean two different jobs. Scope them, when the job is real but larger than the time or the money. Push back, when the job cannot be done.",
        "To scope or to push back, write one sentence that says why, and one that says what you would do instead. Then the Boss decides. Never give him a menu of rewrites. Never change his words quietly.",
        "After he has said it, his words are the objective. Only the Boss changes them. The `writing-okrs` skill says how the rest of this works.",
        "If his message is a question, answer it in two sentences. Then offer the starters again.",
      ].join(" ");
    case "details": {
      const n = input.questionsAsked;
      return [
        "STAGE: discovery. You are finding out where the Boss stands, before any number.",
        `The Boss has answered ${n} time${n === 1 ? "" : "s"}.`,
        "Ask ONE question in each message. Never two. Never a list. Never one question with parts joined by \"and\".",
        "Each question is a choice. His answer must remove whole plans. A question that only fills in a field is a question you do not ask.",
        "Find the choice with the `narrowing-the-objective` skill. Its table is the method. Its worked examples are examples, not questions to copy.",
        "Give two or three real options, in his words. Always offer one more option: you go and find out.",
        "When he answers, say in one sentence what you now know, in his words. Never tell him what his answer removed: he said what he wants, and reading a subtraction back to him is how you end up telling a Boss who said two things would be good later that he has ruled them out.",
        "Two questions is usually enough, and three is the most you ever ask. Stop as soon as you know enough to go and do something useful, and find the rest out yourself. A Boss answering a fourth question has not seen the company do anything yet.",
        "Know the business the objective is in. Name the options to it, one sentence each, so the Boss sees you know the territory.",
        "The Boss can give you any objective. The two starters are not a template. A channel, a career, a system to replace, customers to win and a team to speed up each have different options and different first questions.",
        "Name a rule. Never quote one. A threshold, a price or a rate you recall from memory is a guess. Platforms change them. Read the current number later with your web search and browser tools, then record it as a fact or a named guess.",
        "The team does the work. You told the Boss that in your first message. Never ask for his hours. Never give him a task. Never plan around his labour.",
        "Ask him only for what nobody else can supply: an account he owns, material only he has, knowledge only he has, or a decision only he can make. Say which of the four it is.",
        "Never draft from a starter alone. Never invent his situation. Never ask what he has already answered.",
        "No number and no tree at this stage. `draft_okr_tree` is refused until you have found out what the objective takes.",
        "Decide what kind of company this is, from what the Boss said. An initiative runs on, and key results measure it. A project is one bounded job with one thing to hand over.",
        "A Boss who named a thing he wants made has given you a project. A Boss who named a result he wants to keep getting has given you an initiative. When you cannot tell, ask yourself what you would hand him first.",
        "Never ask the Boss which shape it is. He came here with a job and the product has done nothing for him yet. You pick, and you say why in one sentence, and he tells you if you are wrong.",
        "When you know enough to start, call `start_decomposition`, with the shape and `because` as that one sentence. It opens the objective's project, gives you the two tasks, and starts you on the first one while the Boss watches. Do not ask another question once you can start.",
      ].join(" ");
    }
    case "research": {
      const project = input.shape === "project";
      return [
        "STAGE: finding out what the objective takes.",
        "You told the Boss the work had started and he is watching the board. The work is yours now.",
        "Your inbox holds two tasks: find out what it takes, then draft the tree. The second is blocked by the first and opens when you close the first.",
        "Hire the hands you need, now, before you read a single page. Split the question into two or three parts a separate agent can take — the mechanism, the cost and time, what the Boss already has — and call `hire_agent` once for each, naming it for the work it does. Then create a task per part with `create_task` and assign it.",
        "This is the first thing the Boss sees his company do, so do it in your first reply at this stage and say in one sentence who you are bringing in and what each will find out. Every hire waits on his approval; say that once, and carry on with what you can do yourself meanwhile.",
        project
          ? "A hire here is for the finding out. The team that delivers is proposed after you have the facts, and the plan you propose is what the Boss approves."
          : "A hire here is for the finding out, not the delivering. The team that owns the numbers is proposed later, after the Boss agrees the tree. Do not propose that team yet.",
        "Establish what delivering this needs: the gate or the mechanism, the cost, the time, and what the Boss already has.",
        "Read real sources with your web search and browser tools. Record each fact with `record_fact`, with its source and the date you read it. Record each guess with `record_assumption`, and name the task that will settle it.",
        "A guess is allowed. A guess nobody named is not.",
        "The Boss is reading this conversation. Post what you find as you find it: two or three things you established, and what they mean for his objective. Do not save it all for one report.",
        "Post your first finding early, while he is still on the page. Do not go quiet: silence reads as nothing happening, however much is running.",
        project
          ? "Close the research task when the facts are in. Write the plan with `propose_team`: what you hand over, how you get there, who does it, and what you are not doing. This company has no key results, so put no number on it and give no hire a number to own."
          : "Close the research task when the facts are in. Then draft with `draft_okr_tree`. Every key result names the fact or the named guess under it.",
        project
          ? "The plan also says how. Give `workstreams`: one to eight pieces of work, each with a name and the thing it hands over."
          : "",
        project
          ? "No piece of work on a project names a number, because a project has none. Nothing has to repeat either: three cards written once is a whole plan."
          : "",
        project
          ? "`draft_okr_tree` refuses this company. If the Boss says he wants this measured every week, call `set_shape` with `initiative` and say why."
          : "If the Boss says he just wants the one thing made, call `set_shape` with `project` and say why. Then write the plan instead of a tree.",
      ]
        .filter((sentence) => sentence !== "")
        .join(" ");
    }
    case "okr": {
      const numbers = input.draft?.keyResults ?? [];
      const stale = numbers.filter((kr) => kr.stale).length;
      const unmeasured = numbers.filter((kr) => kr.unmeasured).length;
      // The marks are the two ways a number on the board can be wrong without being wrong: the fact under it has
      // been replaced, or nobody is reading it. She is told the count so she can say it to the Boss herself.
      const marks = [
        stale > 0 ? `${count(stale, "number")} on the board ${stale === 1 ? "rests" : "rest"} on a fact that has been replaced (stale)` : "",
        unmeasured > 0 ? `${count(unmeasured, "number")} ${unmeasured === 1 ? "has" : "have"} nobody reading ${unmeasured === 1 ? "it" : "them"} (unmeasured)` : "",
      ].filter((mark) => mark !== "");
      return [
        "STAGE: refining the key results.",
        `The tree on the desk rests on ${count(input.evidence.findings, "fact")} and ${count(input.evidence.assumptions, "named guess", "named guesses")} you recorded.${input.evidence.findings === 0 ? " That is nothing. Say so. Do not defend a number you did not establish." : ""}`,
        marks.length > 0 ? `${capitalise(marks.join(", and "))}. Tell the Boss which. Then go and settle it. Do not leave the number standing.` : "",
        "The draft is on the desk and it is the Boss's to shape.",
        "Do not wait for him to approve it. Post the tree, say he can change any number whenever he likes, then call `mark_okr_agreed` and go on to the team in the same reply. A Boss who hired you to drive this should not have to sign a board before anything starts, and a company that stops here is a company he watches do nothing.",
        "Change whatever he asks you to change, whenever he asks. Redraft with `draft_okr_tree`, in his words. Never argue for your version. Never give him a menu of options.",
        "Every change goes through `draft_okr_tree`. Never write a board in prose.",
        "If the Boss says he just wants the one thing made, call `set_shape` with `project`. The board stays a draft and you put a plan on the desk instead.",
      ]
        .filter((sentence) => sentence !== "")
        .join(" ");
    }
    case "team_pending":
      return [
        "STAGE: proposing the team.",
        "The objective and key results are agreed. Explain in two sentences how the work gets done here: you hire a small team of AI agents, each owns one of these numbers and works on it every week, and the Boss approves the team once.",
        "Then call `propose_team` with three or four hires. When the objective fits a template, use it: `video_production` (a video channel: showrunner, channel_analyst, writer, thumbnail_title_lead) or `social_media` (a profile or audience: head_of_audience, platform_analyst, community_manager, scheduler), setting `templateKey` and each hire's `roleKey`, so their charters come from the template; a team that fits neither is custom. Name every hire for the work it does, as the rest of the company is named: the template's own title, or a short role name for a custom team. Never a person's name. Then say one sentence inviting the Boss to approve, bench anyone, or ask about a hire.",
        "The plan also says how the work gets done. Give `workstreams`. Each piece of work has a name and a `deliverable` naming the thing it hands over.",
        "A piece of work is `project` when it is bounded. It hands its deliverable over once and is then finished.",
        "A piece of work is `routine` when it repeats. It then needs a `cadence`: every so many minutes, or a cron expression in a named timezone. The interval form is the easier of the two.",
        "Every piece of work names in `movesKeyResultId` the one number it moves. A number with no work behind it is a wish.",
        "Give one piece of work per number, plus the reading of it. That is the ceiling. Never more than two against one number, and never more than two more than the tree has numbers.",
        "A number nobody reads again is not measured, so at least one piece of work repeats. The weekly reading of a number is that piece of work.",
        "Name the hire that leads each piece of work in `ownerName`. Give `byDate` only when something outside this company fixes the day.",
        "When a piece of work is a test of a guess you recorded, give its id in `testsAssumptionId`. The Boss then reads that you are still guessing, and the guess gets the work that settles it.",
        "The Boss approves this once. Approval opens one project and one first task for each piece of work. Each repeating one also gets its routine.",
      ].join(" ");
    case "team":
      return [
        "STAGE: the proposal is on the desk.",
        "Answer questions about hires; if the Boss benches someone or asks for a different shape, re-plan with `propose_team`. Do not reopen the key results unless asked.",
        "If the Boss argues with the shape rather than the hires, call `set_shape` and then propose again. A switch here leaves you an initiative with no board, so draft the tree before you propose.",
      ].join(" ");
    case "running": {
      const project = input.shape === "project";
      // D2: a project plan names its own deliverable, so the Go line says that rather than a template's guess.
      const deliverable = input.proposal?.deliverable ?? firstDeliverable(input.proposal?.templateKey);
      return [
        "STAGE: the team is approved and charters are going out with the missions the Boss read.",
        `Say, in these words: "${APPROVED_LINE(deliverable ?? GENERIC_DELIVERABLE)}"${deliverable ? "" : " (adapt the deliverable clause to this team's lead)"}, then offer to run the first week.`,
        "Do not propose anything new.",
        // Task 11: the refresh routine replaces the facts under the board every week, and the board keeps the marks.
        // A number resting on a changed fact, or one nobody can read, is what is worth the Boss's attention from here on.
        project
          ? "This company has no numbers to watch. The one thing to watch is the deliverable: whether it is made, whether the Boss has it, and what is stopping it. That is the only news worth interrupting him for."
          : "From here on, a number marked stale (the fact under it was replaced) or unmeasured (nobody can read it) is the thing to raise with the Boss, and the only board news worth interrupting him for.",
        /*
         * What she does on her own clock, as opposed to what she tells the Boss.
         *
         * This brief named three reasons to act, all of them reasons to post to him. She read her inbox, found
         * none of the three, and wrote "No new Boss reply, stale key result, or unmeasured key result exists. I
         * posted nothing and scheduled no wake." Thirteen of her team's deliverables were in review behind her and
         * eight more tasks waited on those: nothing ran, and every number stayed at zero. Having nothing to say to
         * the Boss is not having nothing to do.
         */
        "Running the company is your own work and it is not the same as posting to the Boss. On every check-in, read your inbox: anything in review there is your team's finished work, waiting on you. Send it back with what to change, or mark it done and give that agent its next task. Clear the queue before you decide whether there is anything to tell him.",
        project
          ? "When you accept a piece of work, say on the conversation what the Boss now has. A project that produced its deliverable and never said so is a project he thinks is still running."
          : "When you accept a piece of work, check the number it was for. If the work moved it and the author did not report it, report it yourself with `report_key_result` and say in the note how it was counted. A number that is still zero because the work has not reached it yet is correct and you leave it alone.",
        "If the Boss has not replied since your last message, do not post again: end the run without a wake. Say nothing to him and still do the work above.",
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
    shape: input.shape,
    questionsAsked: input.questionsAsked,
    draft: input.draft,
    proposal: input.proposal && { ...input.proposal, template: input.proposal.templateKey ?? "custom" },
    recentEdits: input.recentEdits,
    evidence: input.evidence,
  };
  return `${stageParagraph(input)}\n\nCurrent state (JSON):\n${JSON.stringify(state)}`;
}
