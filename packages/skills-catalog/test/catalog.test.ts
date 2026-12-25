import { mkdtempSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SOLUTIONS } from "@hindsightai/shared";
import { describe, expect, it } from "vitest";
import { allSolutionSkills, builtInOf, readSkillDirectory, readSkillsRoot, shippedSkills, solutionSkills } from "../src/catalog";

describe("the shipped skills", () => {
  /** Every one parses, every one teaches a method, and the set is the one the catalog ships. */
  it("are all present, each parsing and named by its directory", () => {
    const names = shippedSkills().map((skill) => skill.slug);
    expect(names).toEqual(["answering-a-chat-message", "asking-for-and-doing-a-review", "asking-the-person-to-answer-or-approve", "asking-the-person-to-connect-a-tool", "changing-how-the-team-works", "changing-the-plan", "getting-stopped-work-moving-again", "handing-work-to-another-agent", "hiring-an-agent", "keeping-hypotheses", "learning-from-results", "memory-protocol", "metrics-and-ledger", "planning-the-schedule-of-a-goal", "researching-before-the-plan", "reviewing-a-completed-work-product", "reviewing-the-strategy", "splitting-work-into-tasks", "starting-and-ending-a-task", "testing-two-values-of-a-choice", "working-in-a-browser", "writing-down-a-suggestion", "writing-for-a-reader", "writing-the-first-plan", "writing-the-north-star"]);
    for (const skill of shippedSkills()) {
      expect(skill.files[0]?.path).toBe("SKILL.md");
      expect(skill.frontmatter.description.length).toBeGreaterThan(20);
    }
  });

  /** A skill that requires another names one that exists; a dangling requirement is a prompt with a hole in it. */
  it("each description says when an agent opens the skill", () => {
    const others = [...shippedSkills(), ...allSolutionSkills()].filter((skill) => !skill.frontmatter.description.startsWith("Open this when ")).map((skill) => skill.slug);
    expect(others).toEqual([]);
  });

  it("the title of handing-work-to-another-agent is the name of the skill, and its text has no idiom", () => {
    const skill = shippedSkills().find((entry) => entry.slug === "handing-work-to-another-agent")!;
    expect(skill.files[0]!.body).toMatch(/^# Handing work to another agent$/m);
    expect(skill.files[0]!.body).not.toMatch(/pair of hands/);
  });

  it("require only skills that are also shipped", () => {
    const names = new Set(shippedSkills().map((skill) => skill.slug));
    for (const skill of shippedSkills()) for (const required of skill.frontmatter.requires) expect(names.has(required), `${skill.slug} requires ${required}`).toBe(true);
  });

  /** Set 1: the skills that say how to use Flywheel. Every agent gets each one. */
  it("mark as built in the skills that every agent needs", () => {
    expect(builtInOf(shippedSkills).map((skill) => skill.slug)).toEqual(["asking-for-and-doing-a-review", "asking-the-person-to-answer-or-approve", "asking-the-person-to-connect-a-tool", "getting-stopped-work-moving-again", "handing-work-to-another-agent", "hiring-an-agent", "learning-from-results", "memory-protocol", "metrics-and-ledger", "starting-and-ending-a-task", "testing-two-values-of-a-choice", "writing-for-a-reader"]);
  });

  /** A run closes the set over `requires`. A required skill that is not built in can be missing in an organization. */
  it("mark as built in each skill that a built-in skill requires", () => {
    const builtIn = new Set(builtInOf(shippedSkills).map((skill) => skill.slug));
    for (const skill of builtInOf(shippedSkills)) for (const required of skill.frontmatter.requires) expect(builtIn.has(required), `${skill.slug} requires ${required}`).toBe(true);
  });

  it("mark no skill of a solution as built in", () => {
    expect(allSolutionSkills().filter((skill) => skill.frontmatter.builtIn === true)).toEqual([]);
  });

  /** P27: agents posted two near-identical comments in a row. The principles every agent reads say not to. */
  it("tell every agent to post one comment per step", () => {
    const principles = shippedSkills().find((skill) => skill.slug === "starting-and-ending-a-task");
    expect(principles?.files[0]?.body).toContain("Post one comment per step. Do not restate a comment you just posted.");
  });

  /** Recommendation 3: the Producer made 67 children and gave none an order. The delegation skill tells an agent how. */
  it("tell an agent to give the order when it delegates", () => {
    const delegation = shippedSkills().find((skill) => skill.slug === "handing-work-to-another-agent");
    expect(delegation?.files[0]?.body).toContain("blockedByTaskIds");
  });

  it("teach the reviewer to read the deliverable document itself, with no copy", () => {
    const review = shippedSkills().find((skill) => skill.slug === "asking-for-and-doing-a-review")!;
    expect(String(review.frontmatter.version)).toBe("21");
    expect(review.files[0]!.body).toContain("request_task_changes");
    expect(review.files[0]!.body).toContain("The work is the deliverable document. Read it with `read_deliverable`.");
    expect(review.files[0]!.body).toContain("Do not copy the text into a task document or a comment to review it.");
  });

  /** Run of 2026-11-30: the Editor asked the boss to run the media install, and the request gave no command. */
  it("teach the team to give the boss the command of the media install", () => {
    const body = solutionSkills("run-a-youtube-channel").find((skill) => skill.slug === "working-on-the-youtube-channel")!.files[0]!.body;
    expect(body).toContain("give the command `flywheel media install` in full");
    expect(body).toContain("set `needsPerson` to true");
  });

  /**
   * 2026-11-22, Short 6. MYORGA-801: the Editor wrote a version for a new video and never handed the video over.
   * MYORGA-818: a working clip handed over after the final reached the person for approval.
   */
  it("teach the Editor that only the final MP4 goes over with deliverable: true", () => {
    const playbook = solutionSkills("run-a-youtube-channel").find((skill) => skill.slug === "working-on-the-youtube-channel")!;
    expect(String(playbook.frontmatter.version)).toBe("54");
    // Plan 2026-12-01, task 1.1: the method of the Build and Upload stages moved from the role files to the skills of those stages.
    const editor = solutionSkills("run-a-youtube-channel").find((skill) => skill.slug === "designing-and-animating-a-video")!.files.find((file) => file.path === "building-the-video.md")!.body;
    expect(editor).toContain("Hand over the final MP4 with `hand_over`, its path in the shared directory and `deliverable: true`.");
    expect(editor).toContain("Hand over a draft, a sample or a seam check without the flag.");
    expect(editor).not.toContain("update_work_product`. Do it before");
    const publisher = solutionSkills("run-a-youtube-channel").find((skill) => skill.slug === "uploading-a-video")!.files[0]!.body;
    expect(publisher).toContain("`browser_upload` with `assetId`");
  });

  it("name no removed tool or input in any shipped skill", () => {
    for (const skill of shippedSkills()) for (const file of skill.files) expect(file.body, skill.slug).not.toMatch(/move_task|forStage|deliverableTypeId|open_pull_request|get_pull_request|merge_pull_request|close_pull_request|choose_repository/);
  });

  /** 2026-11-30: a lead gave itself 2 research tasks. They started 2 more runs of the lead, and 2 runs wrote the same document 1 second apart. */
  it("teach the lead to research inside its own run before the plan, with no task for itself", () => {
    const skill = shippedSkills().find((candidate) => candidate.slug === "researching-before-the-plan")!;
    expect(String(skill.frontmatter.version)).toBe("7");
    const body = skill.files[0]!.body;
    // The answers document quotes the catalog's description of the entry. The lead does not read it as a wish of the boss.
    expect(body).toContain("The description of the entry in that document is the catalog's text. The boss did not write it");
    expect(body).toContain("Until the boss accepts the plan, you have no team.");
    expect(body).toContain("Create no task for research that you'll do yourself.");
    expect(body).toContain("`upsert_document` with a key that exists replaces the text of that document.");
    expect(body).not.toContain("create research tasks");
  });

  it("checks reused evidence where it affects a decision", () => {
    const body = shippedSkills().find(skill => skill.slug === "asking-for-and-doing-a-review")!.files[0]!.body;
    const stage = body.split("## Reviewing a work product in your stage")[1]!.split("\n## ")[0]!;
    expect(stage).toContain("`reviewOffer`");
    expect(stage).toContain("exact revisionId");
    expect(stage).toContain("what remains uncertain");
    expect(stage).toContain("at most two sentences");
    expect(stage).toContain("revision history");
    expect(stage).toContain("Keep internal instructions out");
    expect(stage).toContain("section heading");
    expect(stage).toContain("shared references");
    expect(stage).toContain("each recommendation");
    expect(stage).toContain("An empty reference");
    expect(stage).toContain("permission");
  });

  /** Run six, fault 8: a sweep with nothing to sweep asked the person to review its empty report. */
  it("teach that a check with nothing to do closes without a review", () => {
    const skill = shippedSkills().find((candidate) => candidate.slug === "asking-for-and-doing-a-review")!;
    expect(String(skill.frontmatter.version)).toBe("21");
    expect(skill.files[0]!.body).toContain("A check that found nothing to do needs no review.");
  });

  /** Part E, Task E3b: a lead read a teammate's raw runtime error and asked the person for another setup. */
  it("teach a lead to read a teammate's runtime fault and leave the fix to the server", () => {
    const body = shippedSkills().find((candidate) => candidate.slug === "getting-stopped-work-moving-again")!.files[0]!.body;
    expect(body).toContain("## When the system blocks a teammate");
    expect(body).toContain("Do not ask the boss for a different setup.");
    expect(body).toContain("The server brings the fix to the boss on one card");
  });

  /** Part 8: a step another agent does on its own inputs is a child task, and the child names those inputs. */
  it("teach a child task per step, with its inputs named, and a step of a work product that names it", () => {
    const skill = shippedSkills().find((candidate) => candidate.slug === "handing-work-to-another-agent")!;
    expect(String(skill.frontmatter.version)).toBe("33");
    const body = skill.files[0]!.body;
    const stage = body.split("## What the task of a stage says")[1]!.split("## When to delegate")[0]!;
    expect(stage).toContain("requested output itself");
    expect(stage).toContain("`documentIds`");
    expect(body).toContain("For each document, decide whether the assignee needs it to do this task.");
    expect(body).toContain("The prompt holds no text of a listed document.");
    expect(body).toContain("Give its `documentId` in `documentIds` of `create_task`.");
    expect(body).toContain("A subtask does not get the documents of its parent.");
    expect(body).toContain("Give `workProductId` when you create it.");
    expect(body).toContain("Give each input document by its key, and the task that holds it by its identifier.");
    expect(body).toContain("A review is a stage of the work product.");
    expect(body).not.toMatch(/```|example|for instance|such as|e\.g\./m);
    // The sample title an agent could copy is gone.
    expect(body).not.toContain("Landing page");
  });

  /**
   * Run seven, fault N2: the agents set in_review by hand, and nobody woke to review. Spec 2026-11-03: a review is a
   * stage of the work product, and a done task moves the work product into it.
   */
  it("teach a review as a stage the done moves the work product into, and a check as a close with its result", () => {
    const delegation = shippedSkills().find((candidate) => candidate.slug === "handing-work-to-another-agent")!.files[0]!.body;
    expect(delegation).toContain("The done moves the work product to the review stage.");
    expect(delegation).toContain("A check that writes its own result closes with that result.");
    expect(delegation).not.toMatch(/```|example|for instance|such as|e\.g\./m);
  });

  it("teach the reviewer of a work product to decide with a note, and that the send-back closes its task", () => {
    const body = shippedSkills().find((candidate) => candidate.slug === "asking-for-and-doing-a-review")!.files[0]!.body;
    expect(body).toContain("## Reviewing a work product in your stage");
    expect(body).toContain("To approve it, mark your task done with `update_task` and a `resolution`");
    expect(body).toContain("To send it back, move it with `move_work_product` to the earlier stage that must change it.");
    expect(body).toContain("The send-back closes your task. Do not mark it done first: a done moves the work product on.");
    expect(body).not.toMatch(/```|example|for instance|such as|e\.g\./m);
  });

  /** Plan Part F, Task F1: a review answers each check of the person's rules before it decides. */
  it("teach the reviewer to answer each check with record_review before it decides", () => {
    const body = shippedSkills().find((candidate) => candidate.slug === "asking-for-and-doing-a-review")!.files[0]!.body;
    expect(body).toContain("Before you decide, answer every check in the Rules section that applies to this stage. Use record_review.");
    expect(body).toContain("A check you cannot answer is a failed check. Say why in its note.");
  });

  /**
   * Skill 5 of the 2026-11-25 rewrite. Run seven, fault N5 (the Watcher searched for customer pages) is now taught by
   * writing-and-checking-a-battlecard. Every agent reads the rules first, and writes the steps of a task in its thread.
   */
  it("teach an agent to read the rules first and to post the steps of a task in its thread", () => {
    const skill = shippedSkills().find((candidate) => candidate.slug === "starting-and-ending-a-task")!;
    expect(String(skill.frontmatter.version)).toBe("32");
    expect(String(skill.frontmatter.description)).toMatch(/^Open this when |^Open this before /);
    const body = skill.files[0]!.body;
    expect(body).toContain("The maker attached a document because the task needs it. Read it with `get_document` before the step that needs it.");
    expect(body).toContain("The prompt holds no text of a listed document.");
    expect(body).toContain("Give `documentIds` on `update_task`. The new list replaces the old list, so give the id of each document that stays.");
    expect(body).toContain("Read another listed document with `get_document` only when the task needs it.");
    expect(body).toContain("When a document is long and the task needs 1 part of it, call `get_document` with `outline` first.");
    expect(body).toContain("Then call `get_document` with `section` and the text of that heading.");
    expect(body).toContain("When you change 1 part of a document that exists, call `edit_document`.");
    expect(body).toContain("Send the whole text with `upsert_document` only for a new document, or when you write the document again from its start.");
    expect(body).not.toContain("list_documents");
    expect(body).toContain("Read the rules and the boss's answers about what the work may contain.");
    expect(body).toContain("When the task has no steps, post the steps in the thread before you do any other work:");
    expect(body).toContain("Post the changed steps in the thread, and write what made you change them.");
    expect(body).not.toContain("suggest_improvement");
  });

  /**
   * 2026-11-18: a video team asked the person how a finished cut should be rendered. The person hired the team
   * because they do not know how. The team finds its own way and asks only about money, accounts and taste.
   */
  it("teach an agent never to ask the boss how to do the work, and name what the boss decides", () => {
    const body = shippedSkills().find((candidate) => candidate.slug === "starting-and-ending-a-task")!.files[0]!.body;
    const section = body.slice(body.indexOf("## Choices you make yourself"), body.indexOf("## Before your run ends"));
    expect(section).toContain("which tool to use, how to build a thing, and how to do a step. Do not ask the boss about these choices.");
    expect(section).toContain("Respect the budget, account permissions, rules and decisions the boss reserved.");
    expect(section).not.toContain("a matter of the boss's own taste or business.");
    expect(section).toContain("Do not create a task to get approval the boss never required.");
    expect(section).not.toMatch(/video|render|channel|subscriber/i);
  });

  /** The install writes no plan. The lead writes it from its research and the confirmed north star, commitments first. */
  describe("writing-the-first-plan", () => {
    const skill = () => shippedSkills().find((candidate) => candidate.slug === "writing-the-first-plan")!;
    const body = () => skill().files[0]!.body;
    const part = (heading: string) => body().slice(body().indexOf(heading)).split(/\n##+ /)[0]!;

    it("distinguishes a request to spend from what running the team costs", () => {
      expect(body()).toContain("spending that needs approval");
      expect(body()).toContain("agent usage");
    });

    it("keeps the internal queue separate from what the reader receives", () => {
      const note = part("## What goes in it");
      expect(note).toContain("When will the reader hear from you again?");
      expect(note).toContain("queue limits");
      expect(note).toContain("what the reader gets and when");
      expect(note).toContain("what must happen before work resumes");
      expect(note).not.toContain("if several items need attention together");
    });

    it("opens with the first commitment and keeps the prior decision as a reference", () => {
      expect(String(skill().frontmatter.version)).toBe("37");
      // The first task of the lead no longer starts with the id of the function. The prompt gives it.
      expect(body()).toContain("Give the `businessFunctionId` of your function, and the reason. Your prompt gives it where it says that you lead the function.");
      expect(String(skill().frontmatter.description)).toMatch(/^Open this when /);
      expect(part("## What goes in it")).toContain("one plain paragraph before any heading");
      expect(part("## What goes in it")).toContain("first delivery");
      expect(part("## What goes in it")).toContain("Research is not authorization");
      expect(part("## What goes in it")).toContain("never by default");
      expect(part("## What goes in it")).toContain("Do not repeat it");
      for (const tool of ["propose_north_star_change", "propose_hypothesis", "list_hypotheses", "set_goal", "schedule_work", "write_plan"]) expect(body(), tool).toContain(`\`${tool}\``);
    });

    /** Part 3: an entry with a pilot step starts the work in the pilot, so the plan task only hires. */
    it("tells the lead to schedule no work when the task says a pilot comes later", () => {
      expect(part("## After the plan is accepted")).toContain("When your task says that a pilot comes later, do steps 1 to 3 and then mark your task done. Schedule no work and create no work item: the pilot step starts the work.");
    });

    it("asks once for the next decision and keeps unrelated choices outside the plan", () => {
      const note = part("## What goes in it");
      expect(note).toContain("State each commitment once");
      expect(note).toContain("Put the basis for the schedule in `reason`");
      expect(note).toContain("Keep separate decisions out of this request");
      expect(note).not.toContain("What will the team do first, and what will that produce?");
    });

    it("bases the first review on real dependencies, independently of recurring work", () => {
      const note = part("## What goes in it");
      expect(note).toContain("Start independent work as soon as the plan is approved");
      expect(note).toContain("Do not count the reader’s review time");
      expect(note).toContain("Without a reliable estimate");
      expect(note).toContain("Honor dates the reader supplied");
      expect(note).not.toContain("first delivery and by when");
    });

    it("does not anchor initial coverage to a default calendar week", () => {
      const normal = solutionSkills("watch-competitors").find(s => s.slug === "what-is-normal-in-watching-competitors")!;
      expect(normal.files[0]!.body).not.toContain("a current card within 7 days");
    });

    it("does not require a research finding to justify the requested work", () => {
      const note = part("## What goes in it");
      expect(note).not.toContain("Give one reason from the strongest evidence");
      expect(note).toContain("Only cite research if it changes a decision");
      expect(note).toContain("after the first delivery");
      expect(note).toContain("approval and distribution");
    });

    it("separates material evidence from guesses and records hypotheses outside the plan", () => {
      expect(part("## What goes in it")).toContain("strongest evidence");
      expect(part("## What goes in it")).toContain("Silence");
      expect(part("## What goes in it")).toContain("who made the claim");
      expect(part("## What goes in it")).toContain("when you will change course");
      expect(part("## Work out the details")).toContain("Never present a guess as a fact");
      expect(part("## Work out the details")).toContain("how to test them");
    });

    /** 2026-11-30: a lead hired every role of its entry the minute the plan was accepted. The list of roles is a list of what exists. */
    it("teaches the lead to hire for the work of the first weeks, with a reason from the strategy for each hire", () => {
      const hires = part("### Who to hire");
      expect(hires).toContain("Don't copy the list into the plan as the team.");
      expect(hires).toContain("Hire a role now only for work of the first weeks that no agent of the team can do, or that the agent who made the work must not do.");
      expect(hires).toContain("Give each hire a reason that comes from the strategy");
      expect(hires).toContain("Leave future hires out until needed");
      expect(hires).toContain("When the first weeks need several roles, hire them, each with its own reason.");
      expect(hires).toContain("Give only the agents you hire now.");
      expect(hires).not.toMatch(/video|channel|page|article|search|for instance|such as|e\.g\./i);
    });

    /** A lead wrote a plan of 15,027 characters that read as the notes of the team. The boss had to accept that text. */
    it("says who reads the plan and that it stays short, with the detail in the research documents", () => {
      expect(body()).toContain("every agent on the team gets the plan in its prompt on every task");
      const short = part("## Keep it short");
      expect(short).toContain("The server refuses a plan longer than 20,000 characters.");
      expect(short).toContain("Detail belongs in your research documents and in the skills of each step.");
      expect(body()).toContain("Leave out tool names, document keys and task identifiers.");
      // The card reads the agents to hire from the list the lead gives the server, and from no heading of the plan.
      expect(body()).toContain("Give the same agents to the server in `hires` of `write_plan`");
      expect(body()).not.toMatch(/Agents to hire|same level/);
      const change = shippedSkills().find((candidate) => candidate.slug === "changing-the-plan")!.files[0]!.body;
      expect(change).toContain("Write again each sentence of it that is no longer true.");
      expect(change).toContain("The boss reads the reason.");
      expect(change).not.toMatch(/first part|2 parts/);
    });

    it("names no domain and supplies no answer an agent can copy", () => {
      expect(body()).not.toMatch(/```|example|for instance|such as|e\.g\.|https?:/im);
      expect(body()).not.toMatch(/\b(video|channel|site|audience|profile|subscribers|followers|article|blog|seo|keyword|marketing|views|post|newsletter|competitor|customer|search)\b/i);
      expect(body()).not.toContain("\u2014");
    });
  });

  /**
   * 2026-11-30: a lead quoted the description of its catalog entry as the choice of the boss, and proposed in the
   * minute it asked the boss a question the north star depended on.
   */
  describe("writing-the-north-star", () => {
    const skill = () => shippedSkills().find((candidate) => candidate.slug === "writing-the-north-star")!;
    const body = () => skill().files[0]!.body;
    const part = (heading: string) => body().slice(body().indexOf(heading)).split(/\n##+ /)[0]!;

    it("keeps guesses out of the proposed scope in the lead instructions", () => {
      expect(body()).not.toContain("as your guess");
      expect(body()).toContain("Leave guesses in your research.");
      expect(body()).toContain("If a missing fact would change the goal, ask before proposing it.");
    });

    it("teaches what the north star says: the full picture of what the boss wants, with no finish line", () => {
      expect(String(skill().frontmatter.version)).toBe("10");
      expect(String(skill().frontmatter.description)).toMatch(/^Open this when /);
      const says = part("## What it says");
      for (const line of [
        "- the result the boss wants, in the size and direction they mean it",
        "- who the work is for",
        "- what good work looks like to the boss",
        "- anything the boss told you to avoid, or told you they would trade away",
        "- examples the boss admires, if they gave any",
        "- the numbers that will show whether the team is getting closer",
      ])
        expect(says, line).toContain(line);
      expect(says).toContain("It has no finish line");
    });

    it("tells the lead to give the statement, the body, the numbers in order and the reason", () => {
      const send = part("## Send it and wait");
      expect(send).toContain("Give the north star in one line as the statement, the rest as the body, the numbers in order, and the reason.\n");
    });

    it("lets the lead quote only words the boss typed or picked, and never the catalog's description of the entry", () => {
      const quote = part("## Quote only the boss");
      expect(quote).toContain("You have three kinds of text in front of you:");
      expect(quote).toContain("only for words the boss typed or picked");
      expect(quote).toContain("Never present the catalog's description of the entry as something the boss said or wants.");
      expect(quote).toContain("The boss did not write its description.");
    });

    it("makes the lead wait for an answer the north star depends on before it proposes", () => {
      const wait = part("## Wait for the answers it depends on");
      expect(wait).toContain("wait for the answer");
      expect(wait).toContain("stopsTheTask");
      expect(wait).toContain("Keep the scope the boss gave");
      expect(wait).toContain("nonblocking question");
      expect(wait).toContain("Propose the north star after you have read the answer.");
      expect(body().indexOf("## Wait for the answers it depends on")).toBeLessThan(body().indexOf("## What it says"));
    });

    it("keeps several numbers, and a trade only in the boss's own words", () => {
      expect(body()).toContain("Don't invent a trade.");
      expect(body()).toContain("Write that the boss gives something up only when the boss said so in their own words.");
      expect(body()).toContain("at least 1 and at most 5");
      for (const tool of ["propose_north_star_change", "declare_measure", "write_plan"]) expect(body(), tool).toContain(`\`${tool}\``);
    });

    it("names no domain and supplies no answer an agent can copy", () => {
      expect(body()).not.toMatch(/```|example\b|for instance|e\.g\.|https?:/im);
      expect(body()).not.toMatch(/\b(video|channel|site|audience|profile|subscribers|followers|article|blog|seo|keyword|marketing|views|post|newsletter|competitor|customer|search)\b/i);
      expect(body()).not.toContain("\u2014");
    });
  });

  it("give researching-before-the-plan, writing-the-north-star, writing-the-first-plan, changing-the-plan and changing-how-the-team-works to the lead of every catalog entry, and to nobody else", () => {
    for (const solution of Object.values(SOLUTIONS)) {
      const lead = solution.roles.find((role) => role.lead)?.key;
      for (const slug of ["researching-before-the-plan", "writing-the-north-star", "writing-the-first-plan", "changing-the-plan", "changing-how-the-team-works"]) {
        const declared = solution.skills.filter((skill) => skill.slug === slug);
        expect(declared.map((skill) => skill.roles), `${solution.key} ${slug}`).toEqual([[lead]]);
      }
      expect(solution.skills.some((skill) => skill.slug === "setting-the-mission"), solution.key).toBe(false);
    }
  });

  /** PRD 4.9 and 7: the lead decides each hypothesis, so the lead of every entry gets the skill. */
  it("give keeping-hypotheses to the lead of every catalog entry, and to nobody else", () => {
    for (const solution of Object.values(SOLUTIONS)) {
      const lead = solution.roles.find((role) => role.lead)?.key;
      const declared = solution.skills.filter((skill) => skill.slug === "keeping-hypotheses");
      expect(declared.map((skill) => skill.roles), solution.key).toEqual([[lead]]);
    }
  });

  /** The lead gets "Review the strategy" and "Review the goal", so the lead of every entry gets the skill. */
  it("give reviewing-the-strategy to the lead of every catalog entry, and to nobody else", () => {
    for (const solution of Object.values(SOLUTIONS)) {
      const lead = solution.roles.find((role) => role.lead)?.key;
      const declared = solution.skills.filter((skill) => skill.slug === "reviewing-the-strategy");
      expect(declared.map((skill) => skill.roles), solution.key).toEqual([[lead]]);
    }
  });

  /** PRD 4.6 and 7: the lead answers "Plan the schedule", so the lead of every entry gets the skill. */
  it("give planning-the-schedule-of-a-goal to the lead of every catalog entry, and to nobody else", () => {
    for (const solution of Object.values(SOLUTIONS)) {
      const lead = solution.roles.find((role) => role.lead)?.key;
      const declared = solution.skills.filter((skill) => skill.slug === "planning-the-schedule-of-a-goal");
      expect(declared.map((skill) => skill.roles), solution.key).toEqual([[lead]]);
    }
  });

  describe("planning-the-schedule-of-a-goal", () => {
    const body = () => shippedSkills().find((skill) => skill.slug === "planning-the-schedule-of-a-goal")!.files[0]!.body;

    it("teaches each step of PRD section 7 with the tools of the loop", () => {
      for (const tool of ["list_goals", "schedule_work", "change_scheduled_work", "hold_plan", "list_deliverable_types", "list_hypotheses"]) expect(body(), tool).toContain(`\`${tool}\``);
      expect(body()).toContain("Break each goal into dated work.");
      expect(body()).toContain("Read the result wait of each kind of work.");
      expect(body()).toContain("Schedule only the work a goal needs before its next result shows.");
      expect(body()).toContain("Keep the schedule inside the commitment of the function.");
      expect(body()).toContain("Give each goal of the task one answer.");
      expect(body()).toContain("When a goal ends or is dropped, move or cancel its work.");
      expect(body()).toContain("The rules decide whether the boss approves first.");
    });

    it("supplies no answer an agent can copy, and names no domain", () => {
      expect(body()).not.toMatch(/```|example|for instance|such as|e\.g\.|https?:/im);
      expect(body()).not.toMatch(/\b(video|channel|site|audience|profile|subscribers|followers|article|blog|seo|keyword|marketing|views|post|newsletter)\b/i);
    });

    it("keeps each sentence under 20 words, with no em dash", () => {
      expect(body()).not.toContain("\u2014");
      const sentences = body().replace(/^---[\s\S]*?\n---\n/, "").replace(/^#.*$/gm, "").split(/(?<=[.!?])\s+/);
      for (const sentence of sentences) expect(sentence.trim().split(/\s+/).length, sentence).toBeLessThan(20);
    });
  });

  describe("reviewing-the-strategy", () => {
    const skill = () => shippedSkills().find((candidate) => candidate.slug === "reviewing-the-strategy")!;
    const body = () => skill().files[0]!.body;

    it("teaches a routine check twice a week that most often changes nothing", () => {
      expect(String(skill().frontmatter.version)).toBe("14");
      expect(body()).toContain("update_dashboard_layout");
      expect(body()).toContain('The server opens "Review the strategy" for you about twice a week.');
      expect(body()).toContain("most reviews end with nothing changed or with one small adjustment");
      expect(body()).toContain("Only one review is open at a time.");
      expect(body()).toContain("One low reading is no reason to change the strategy.");
      expect(body()).toContain("An early reading is early.");
      expect(body()).toContain("A larger change needs more evidence than a smaller one.");
      expect(body()).toContain("send the boss nothing");
      // The server opens the review on its time. The skill gives no other rhythm and no judgement of the server.
      expect(body()).not.toMatch(/the time between reviews passed|28 days|on pace|behind/i);
    });

    it("gives the sizes of a response from the smallest, each with its tools", () => {
      const sizes = body().slice(body().indexOf("## 4. Choose the smallest response that fits"), body().indexOf("## 5."));
      const order = ["Change nothing.", "`schedule_work`", "`change_goal`", "`write_plan`"].map((text) => sizes.indexOf(text));
      expect(order.every((at) => at >= 0)).toBe(true);
      expect(order).toEqual([...order].sort((a, b) => a - b));
      for (const tool of ["read_north_star", "list_goals", "read_progress", "list_work_products", "get_work_product", "list_hypotheses", "decide_hypothesis", "list_deliverable_types", "change_scheduled_work", "decide_goal", "set_goal", "propose_hypothesis", "create_task", "ask_user_questions", "report_progress"]) expect(body(), tool).toContain(`\`${tool}\``);
    });

    it("supplies no answer an agent can copy, names no domain, and has no em dash", () => {
      expect(body()).not.toMatch(/```|example|for instance|such as|e\.g\.|https?:/im);
      expect(body()).not.toMatch(/\b(video|channel|site|audience|profile|subscribers|followers|article|blog|seo|keyword|marketing|views|post|newsletter|search)\b/i);
      expect(body()).not.toContain("\u2014");
    });
  });

  describe("keeping-hypotheses", () => {
    const body = () => shippedSkills().find((skill) => skill.slug === "keeping-hypotheses")!.files[0]!.body;

    it("teaches each step of PRD section 7 with the tools of the loop", () => {
      for (const tool of ["list_hypotheses", "propose_hypothesis", "decide_hypothesis", "start_experiment"]) expect(body(), tool).toContain(`\`${tool}\``);
      expect(body()).toContain("Propose a hypothesis when the team is about to change how it works because of a belief.");
      expect(body()).toContain("Give the direction of the measure: up or down.");
      expect(body()).toContain("A goal tests one hypothesis.");
      expect(body()).toContain("The evidence is enough when the change is larger than the noise of the measure.");
      expect(body()).toContain("The lead decides.");
      expect(body()).toContain("Record a failed hypothesis with the same care as a held one.");
      expect(body()).toContain("The rules decide whether the boss approves first.");
    });

    it("supplies no answer an agent can copy, and names no domain", () => {
      expect(body()).not.toMatch(/```|example|for instance|such as|e\.g\.|https?:/im);
      expect(body()).not.toMatch(/\b(video|channel|site|audience|profile|subscribers|followers|article|blog|seo|keyword|marketing|views)\b/i);
    });

    it("keeps each sentence under 20 words, with no em dash", () => {
      expect(body()).not.toContain("\u2014");
      const sentences = body().replace(/^---[\s\S]*?\n---\n/, "").replace(/^#.*$/gm, "").split(/(?<=[.!?])\s+/);
      for (const sentence of sentences) expect(sentence.trim().split(/\s+/).length, sentence).toBeLessThan(20);
    });
  });

  /**
   * UX fixes, Task 2 (friction item 1b): a task for the result never ended. WORKPR-6 stayed open for days and looked
   * stuck. Work that repeats runs on routines, and the lead changes them as the numbers show.
   */
  it("teach the lead to file first tasks that end, run repeating work on routines, and change the routines", () => {
    const first = shippedSkills().find((candidate) => candidate.slug === "writing-the-first-plan")!.files[0]!.body;
    expect(first).toContain("Give each task an end that an agent can reach.");
    expect(first).toContain("Before you create any routine, check that no routine does that work already.");
    expect(first).toContain("`list_routines`");
    const change = shippedSkills().find((candidate) => candidate.slug === "changing-the-plan")!.files[0]!.body;
    for (const tool of ["update_routine", "delete_routine"]) expect(change).toContain(tool);
  });

  /** 2026-11-25: the Analyst wrote 17 plan revisions, 1 for each send-back of a card. The plan doubled in 3 hours. */
  it("teach which events change the plan, and keep a single fault out of the plan", () => {
    const skill = shippedSkills().find((candidate) => candidate.slug === "changing-the-plan")!;
    expect(String(skill.frontmatter.version)).toBe("14");
    expect(String(skill.frontmatter.description)).toMatch(/^Open this when /);
    const body = skill.files[0]!.body;
    expect(body).toContain("For each routine, decide which documents each of its runs needs.");
    expect(body).toContain("The agent of the task reads an attached document with `get_document`.");
    expect(body).toContain("Give the ids of those documents in `documentIds` of `create_routine` or `update_routine`.");
    expect(body).toContain("When a run reads no document, give no document.");
    expect(body).toContain("Change the plan for these events only:");
    expect(body).toContain("You send back 1 work product, or you find 1 fault in 1 work product. Write the change in the note of the send-back.");
    expect(body).toContain("Change only the part that the event affects.");
    expect(body).toContain("Do not write a list of past events or past faults in the plan.");
    expect(body).not.toMatch(/```|example|for instance|such as|e\.g\.|\u2014/im);
    const sentences = body.replace(/^---[\s\S]*?\n---\n/, "").replace(/^#.*$/gm, "").split(/(?<=[.!?])\s+/);
    for (const sentence of sentences) expect(sentence.trim().split(/\s+/).length, sentence).toBeLessThan(20);
  });
  /**
   * UX fixes, Task 10 (friction item 7): the lead split each result into a chain of research, draft, check, correction
   * and approval. Each task needed what another task wrote, so the agents spent 58% of their calls reading the
   * platform. One task finds the facts and writes the result. One independent check follows. Each task stands alone.
   */
  it("teach few tasks for each result: one task finds the facts and writes the result, then one independent check", () => {
    const tasks = shippedSkills().find((candidate) => candidate.slug === "splitting-work-into-tasks")!;
    for (const skill of [tasks]) {
      const body = skill.files[0]!.body;
      expect(body, skill.slug).toContain("Few tasks for each result");
      expect(body, skill.slug).toContain("finds the facts and writes the result");
      expect(body, skill.slug).toContain("one independent check");
      expect(body, skill.slug).toContain("Do not tell an agent to read the documents of another task");
      expect(body, skill.slug).toContain("in its prompt");
      expect(body, skill.slug).not.toMatch(/\u2014|```|for instance|e\.g\./);
      expect(body, skill.slug).not.toMatch(/video|channel|subscriber|follower|profile|battlecard|competitor|customer|views/i);
    }
  });

  /**
   * Part 9 pass test: the lead filed one task per subject from one template, and only the name changed. The lead
   * first learns what is particular about each subject, and the task names what to probe for that subject.
   */
  it("researches each subject without requiring a separate task per subject", () => {
    const body = shippedSkills().find((candidate) => candidate.slug === "writing-the-first-plan")!.files[0]!.body;
    expect(body).toContain("Keep related pieces with one owner");
    expect(body).toContain("Split work for separate delivery");
    const tasks = shippedSkills().find((candidate) => candidate.slug === "splitting-work-into-tasks")!;
    expect(String(tasks.frontmatter.version)).toBe("7");
    expect(tasks.files[0]!.body).toContain("what to probe for this subject");
    expect(tasks.files[0]!.body).not.toMatch(/```|example|for instance|such as|e\.g\./im);
  });

  /** Part 6: an agent's hire starts at once unless a rule from the person holds hires. Part 9: the plan decides who the work needs. */
  it("teach that the plan decides the hires, each with a charter for the job, and that a hire starts at once unless a rule holds it", () => {
    const skill = shippedSkills().find((candidate) => candidate.slug === "hiring-an-agent")!;
    expect(String(skill.frontmatter.version)).toBe("11");
    const body = skill.files[0]!.body;
    // The lead gives the agents the team does not have yet to the server with the plan.
    expect(body).toContain("Hire the agents you gave in `hires` of `write_plan`.");
    expect(body).not.toContain("The team");
    expect(body).toContain("the hire starts at once");
    expect(body).toContain("a rule from the boss holds hires");
    expect(body).toContain("Write the charter for this job");
    expect(body).toContain("While a rule holds the plan, nobody is hired before the plan is accepted.");
    expect(body).not.toContain("Nobody is hired before the boss accepts the plan.");
    expect(body).not.toMatch(/work that repeats|single piece of work|Do not write a charter/i);
    expect(body).not.toMatch(/waits for the operator|approval/i);
    expect(body).not.toMatch(/```|example|for instance|such as|e\.g\./im);
  });

  /**
   * The skill holds what to ask and which tool to call. A tool description says what each argument is, and the server's
   * reply on a stopped call says what to do next. Their own tests check them (agent-mcp descriptions.test.ts, shared
   * held-request.test.ts).
   */
  it("teach the agent to read the thread first, pick the tool by what it needs, and ask before an act a rule asks about", () => {
    const asking = shippedSkills().find((candidate) => candidate.slug === "asking-the-person-to-answer-or-approve")!;
    expect(String(asking.frontmatter.version)).toBe("26");
    expect(String(asking.frontmatter.description)).toMatch(/^Open this when /);
    const body = asking.files[0]!.body;
    expect(body).toContain("When no decision turns on it, do not ask.");
    // Issue #11: on MYORGA-2 the lead asked the narration language of a boss who writes in English.
    expect(body).toContain("When they already settle a choice, use that and do not ask. A choice can be settled by how the boss writes as well as by what the boss says.");
    // How to ask a question: when the work reaches a point only the boss can settle, 1 or 2 at a time, with options, and the work goes on.
    for (const method of [
      "Ask when your work reaches a point that only the boss can settle.",
      "Don't ask something you could find out yourself.",
      "Ask one question at a time, two at most.",
      "Name the next authorized action that depends on the answer.",
      "Build them from what you found, so each one is a real possibility.",
      'The boss can always pick "Something else" and write an answer.',
      "Say in one line what you found that led to the question.",
      "Never ask the boss to describe or define something from nothing.",
      "describe two or three outcomes that pull in different directions",
      "Read the answer narrowly. It tells you what to guard against.",
      "Do not repeat an unanswered question",
      "do that without sending a question.",
      "If the answer changes the work, open a follow-up task.",
      "Set `stopsTheTask` to true only when the work truly can't go on without the answer.",
    ]) expect(body, method).toContain(method);
    expect(body).not.toContain("Put all your questions into one");
    expect(body).not.toContain("Do not go ahead with what you asked about before the boss answers.");
    expect(body).not.toContain("\u2014");
    expect(body).toContain("Read the thread of the task. When the thread has the answer, do not ask.");
    expect(body).toContain("Deliver completed internal work without asking for approval.");
    expect(body).toContain("| Permission required by a rule or an explicit user instruction before the next action | `request_approval`, with the work itself |");
    expect(body).toContain("Before you do an act that a rule in your Rules section tells you to ask about, call `request_approval`.");
    expect(body).toContain("Do not ask about your workspace, your files, your shell, your sandbox, a token or a connection.");
    expect(body).not.toMatch(/```|example|for instance|such as|e\.g\./im);
  });

  /** Part 4: a number goes in as a reading. A Watcher kept counts in its own document and reported 0 after 3. */
  it("teach that a number lives in a reading, never in a document table", () => {
    const skill = shippedSkills().find((candidate) => candidate.slug === "metrics-and-ledger")!;
    expect(String(skill.frontmatter.version)).toBe("5");
    const body = skill.files[0]!.body;
    expect(body).toContain("record_reading");
    expect(body).toContain("once per deliverable per read time");
    expect(body).toContain("Counted by the server today");
    expect(body).toContain("Never keep a table of numbers in a document.");
    expect(body).not.toMatch(/```|^\s*\|.*\|\s*$|example|for instance|such as|e\.g\./im);
  });

  /** A person read a request for a goal and did not understand the terms of the team in it. */
  it("keeps reference prompts distinguishable from answers and names sources", () => {
    const body = shippedSkills().find(s => s.slug === "writing-for-a-reader")!.files[0]!.body;
    expect(body).toContain("question or instruction on its own line");
    expect(body).toContain("descriptive Markdown link");
    expect(body).not.toContain("Do not ask a question and then answer it yourself.");
  });

  it("teach how to write text that the boss reads, with no sample to copy", () => {
    const skill = shippedSkills().find((candidate) => candidate.slug === "writing-for-a-reader")!;
    expect(String(skill.frontmatter.version)).toBe("6");
    const body = skill.files[0]!.body;
    const section = body.slice(body.indexOf("## Text that the boss reads"), body.indexOf("## Words to leave out"));
    expect(section).toContain("The boss did not read your plan, your notes or the output of your tools.");
    expect(section).toContain("Do not use a key, a slug or the name of a field.");
    expect(section).toContain("add 1 concrete example of what the boss will see");
    expect(section).toContain("Give each number its unit, and say what the number counts.");
    expect(section).toContain("Do not point to another document for a fact that the decision needs.");
    expect(section).toContain("Say what the team does when the boss approves, and what the team does when the boss declines.");
    expect(section).toContain("Do not use a word of statistics or of a trade when an everyday word fits.");
    expect(section).toContain("In a comment, write what you did in plain words, because the boss can read it.");
    // The buttons say Approve and Decline. An agent copies the words of the rule into its text.
    expect(section).not.toMatch(/\ba (yes|no)\b/i);
    expect(section).toContain("read it as a person who knows nothing of the work of the team");
    expect(section).not.toMatch(/```|"|for instance|such as|e\.g\./i);
  });

  it.each(["writing-the-first-plan", "reviewing-the-strategy", "keeping-hypotheses", "asking-the-person-to-answer-or-approve", "planning-the-schedule-of-a-goal", "testing-two-values-of-a-choice"])("%s sends the agent to the rules for text that the boss reads", (slug) => {
    const body = shippedSkills().find((candidate) => candidate.slug === slug)!.files[0]!.body;
    expect(body).toContain('Follow the section "Text that the boss reads" of the skill `writing-for-a-reader`.');
  });

  /**
   * Task 4.6: a team tests two values of one choice and writes the result into the mission. The skill teaches
   * the method. It holds no result an agent could copy, and no statistic the server does not give.
   */
  it("teach testing a strategy as a method, with no sample to copy", () => {
    const skill = shippedSkills().find((candidate) => candidate.slug === "testing-two-values-of-a-choice")!;
    expect(String(skill.frontmatter.version)).toBe("9");
    const body = skill.files[0]!.body;
    expect(body).toContain("Give `kept` with `value`: the value that won.");
    for (const tool of ["read_progress", "record_reading", "write_plan", "propose_rule", "start_experiment", "list_experiments", "decide_experiment"]) expect(body, tool).toContain(tool);
    expect(body).toContain("Compare two values that run at the same time.");
    expect(body).toContain("Keep everything else the same.");
    expect(body).toContain("It gives no other statistic.");
    // Part F: the lead records the result on the hypothesis, with its decision. The skill names no fixed heading.
    expect(body).toContain("## 7. Record the result on the hypothesis");
    expect(body).toContain("Then the lead records the result on the hypothesis, with its decision.");
    expect(body).toContain("`decide_hypothesis`");
    expect(body).not.toMatch(/What we do not know yet|The process for each measure/);
    expect(body).not.toMatch(/\bmission\b|upsert_document|What we are testing|What we learned/);
    expect(body).toContain("Do not propose it as a rule.");
    expect(body).not.toMatch(/```|^\s*\|.*\|\s*$|example|for instance|such as|e\.g\./im);
  });

  /**
   * Part E3: the loop on results. The skill teaches the method. The agent judges whether a finding is real. Task G2
   * sets the one count: 5 deliverables on each side. It names no domain and holds no sample an agent could copy.
   */
  describe("learning-from-results", () => {
    const skill = () => shippedSkills().find((candidate) => candidate.slug === "learning-from-results")!;
    const body = () => skill().files[0]!.body;

    it("names the tools of the loop", () => {
      for (const tool of ["list_experiments", "list_hypotheses", "read_progress", "record_reading", "write_skill", "update_routine", "write_plan", "start_experiment"]) expect(body(), tool).toContain(`\`${tool}\``);
    });

    it("teaches each step: settle, pick the far pieces, take one apart, judge real or noise, change the smallest thing, test", () => {
      expect(body()).toContain("median");
      expect(body()).toMatch(/settle/);
      expect(body()).toMatch(/noise/);
      expect(body()).toMatch(/smallest/);
      expect(body()).toContain("Read what the team tried before you change a skill, a routine or the plan.");
      expect(body()).toMatch(/Read the result of the test before you change the same thing again/);
    });

    /** Plan Task N1, PRD 4.11 and 7: each change names the hypothesis, the goal or the test that is its reason. */
    it("asks to link each change to a hypothesis, a goal or a test, with the reason inputs", () => {
      expect(body()).toContain("Link each change to the hypothesis, the goal or the test it comes from.");
      for (const input of ["hypothesisId", "goalId", "experimentId"]) expect(body(), input).toContain(`\`${input}\``);
      for (const tool of ["write_skill", "edit_skill", "update_routine", "write_plan", "hire_agent"]) expect(body(), tool).toContain(`\`${tool}\``);
      expect(body()).toContain("Decisions from results");
    });

    /** Plan Part 4, Task 4.4: a finding about how 1 stage works goes in the skill of that stage. */
    it("puts a finding about how 1 stage works in the skill of that stage, before the next piece goes through it", () => {
      expect(body()).toContain("A result can show how 1 stage does its work. That finding changes the skill of that stage, in the section for how this team does the stage.");
      expect(body()).toContain("Change the skill before the next piece goes through the stage. The plan and the reference documents never take it.");
      expect(body()).toContain("`edit_skill` changes 1 part of 1 file.");
    });

    /** Plan Part F, Task F2: a fault that comes back changes the method that let it through. */
    it("teaches to change the step or the routine that let a fault through again, and to name the line", () => {
      expect(String(skill().frontmatter.version)).toBe("23");
      expect(body()).toContain("report_result_check");
      expect(body()).toContain("both the check's `taskId` and the deliverable's `workProductId`");
      expect(body()).toContain("When one fault comes back, change the skill step or the routine that let the fault through. Say which line you changed.");
    });

    /** Task G2: one count holds. A finding from readings stays a hypothesis under 5 deliverables on each side. */
    it("sets one count of pieces: 5 deliverables on each side before a finding is more than a hypothesis", () => {
      const threshold = "A finding from readings is a hypothesis until it has 5 deliverables on each side.";
      expect(body()).toContain(threshold);
      expect(body().replace(threshold, "")).not.toMatch(/\b(at least|minimum of|no fewer than)\b|\b\d+\s+(pieces|deliverables|readings)\b|\b(two|three|four|five|six|seven|eight|nine|ten)\s+(pieces|deliverables|readings)\b/i);
    });

    it("supplies no answer an agent can copy, and names no domain", () => {
      expect(body()).not.toMatch(/```|^\s*\|.*\|\s*$|example|for instance|such as|e\.g\.|https?:/im);
      expect(body()).not.toMatch(/\b(video|videos|channel|subscribers?|followers?|views|clicks|page|pages|article|blog|seo|keyword|thumbnail|profile|post|posts|email|invoice)\b/i);
    });

    it("keeps each sentence under 20 words, with no em dash", () => {
      expect(body()).not.toContain("\u2014");
      const sentences = body().replace(/^---[\s\S]*?\n---\n/, "").replace(/^#.*$/gm, "").split(/(?<=[.!?])\s+/);
      for (const sentence of sentences) expect(sentence.trim().split(/\s+/).length, sentence).toBeLessThan(20);
    });
  });

  /**
   * The lead changes how the team works for a note of the person, for a rule of the person, and for a result of the
   * team's own work. The skill teaches 1 method for each reason. It holds no text that an agent can copy.
   */
  describe("changing-how-the-team-works", () => {
    const skill = () => shippedSkills().find((candidate) => candidate.slug === "changing-how-the-team-works")!;
    const body = () => skill().files[0]!.body;
    const text = () => body().replace(/^---[\s\S]*?\n---\n/, "");

    it("is a skill of the lead that every agent can open after the 2 skills it requires", () => {
      expect(String(skill().frontmatter.description)).toMatch(/^Open this when you lead a business function /);
      expect(skill().frontmatter.builtIn).toBeUndefined();
      expect(skill().frontmatter.requires).toEqual(["starting-and-ending-a-task", "asking-the-person-to-answer-or-approve"]);
    });

    it("gives each reason for a change: a note, a rule, and a result of the team's own work", () => {
      expect(String(skill().frontmatter.description)).toContain("the boss said so in a note, the boss made, changed or removed a rule, or a result of the team's own work shows it");
      expect(text()).toContain("The method is the same for each reason.");
      expect(text()).toContain("For a result, the reason gives the result and where the team measured it.");
    });

    it("gives each tool of the method by its name", () => {
      for (const tool of ["list_notes_of_the_person", "list_stages", "get_skill", "list_skills", "list_rules", "list_routines", "list_documents", "get_document", "get_agent", "edit_document", "write_plan", "update_stage", "write_skill", "edit_skill", "add_comment", "update_routine", "propose_rule", "change_charter", "list_document_revisions", "update_task"]) expect(body(), tool).toContain(`\`${tool}\``);
    });

    it("teaches each step in its order", () => {
      const steps = ["## 1. Read the reason", "## 2. Decide whether anything lasting changes", "## 3. Read the whole setup", "## 4. Find every place that the change affects", "## 5. Choose the place by what the change is about", "## 6. When a change is right for 1 function and wrong for another", "## 7. Write each change", "## 8. A rule that the boss made, changed or removed", "## 9. Close the task", "## What you do not do"];
      const places = steps.map((step) => text().indexOf(step));
      expect(places.every((place) => place >= 0), steps[places.findIndex((place) => place < 0)]).toBe(true);
      expect(places).toEqual([...places].sort((a, b) => a - b));
      expect(text()).toContain("Do not stop at the first place that fits.");
      expect(text()).toContain("Add no second copy of a line.");
      expect(text()).toContain("Keep a requirement of 1 stage out of the plan.");
      expect(text()).toContain("This is the last choice.");
    });

    /** Plan Part 4, Task 4.4: feedback on a piece of work changes the skill of the stage that made it, before the fix. */
    it("puts feedback about how a stage is done in the skill of that stage, before the fix, and closes the task the fix waits for", () => {
      expect(String(skill().frontmatter.version)).toBe("11");
      expect(text()).toContain("Read the changed lines or values.");
      expect(text()).toContain("cite the edit to its clock");
      expect(text()).toContain("A note on a piece of work can say how that kind of work is done. When the stage skill caused the problem, change that skill. Change the skill before the fix is made. The plan and the reference documents never take it.");
      expect(text()).toContain("When earlier wording misled the agent, replace it at its source with the boss's words.");
      expect(text()).toContain("The fix starts when you close the task. It reads the skill as you left it. So close the task once the skill is changed.");
      expect(text()).toContain("- How 1 stage is done goes in the skill of that stage. It goes in the section for how this team does the stage.");
      expect(text()).not.toContain("the description or the skill");
      expect(text()).toContain("To change 1 part of 1 file, use `edit_skill`.");
    });

    it("teaches the lead to give 1 function its own version of a skill with a new slug and the stages of that function", () => {
      expect(text()).toContain("Give it a slug of its own, and that slug as the name in SKILL.md.");
      expect(text()).toContain("For each one, call `update_stage` with the new slug in `skillSlug`.");
      expect(text()).toContain("So a function cannot have its own version of a built-in skill.");
    });

    it("supplies no answer that an agent can copy, and gives no domain", () => {
      expect(text()).not.toMatch(/```|^\s*\|.*\|\s*$|^\s*>|example|for instance|such as|e\.g\.|https?:/im);
      expect(text()).not.toMatch(/\b(videos?|articles?|blogs?|channels?|profiles?|subscribers?|followers?|previews?|pull requests?|site|sites|audience|seo|keywords?|marketing|views|posts?|newsletters?|competitors?|customers?|emails?|invoices?)\b/i);
    });

    it("keeps each sentence under 20 words, in plain words", () => {
      expect(text()).not.toMatch(/\u2014|\b(objectives?|key results?|assumptions?|org proposals?|workstreams?|chief of staff|company|companies|cases?|catalogues?|names)\b/i);
      const sentences = text().replace(/^#.*$/gm, "").split(/(?<=[.!?:])\s+/);
      for (const sentence of sentences) expect(sentence.trim().split(/\s+/).length, sentence).toBeLessThan(20);
    });
  });

  /** Every agent gets each built-in skill from the organization. An entry that lists one makes a copy that hides it. */
  it("no entry gives a built-in skill to a role", () => {
    const builtIn = new Set(builtInOf(shippedSkills).map((skill) => skill.slug));
    for (const solution of Object.values(SOLUTIONS)) expect(solution.skills.filter((skill) => builtIn.has(skill.slug)).map((skill) => skill.slug), solution.key).toEqual([]);
  });

  /** The memory-protocol skill says where an agent reads what the team learned and where it writes what it learns. */
  describe("memory-protocol", () => {
    const skill = () => shippedSkills().find((candidate) => candidate.slug === "memory-protocol")!;
    const body = () => skill().files[0]!.body;

    it("is version 17", () => {
      expect(String(skill().frontmatter.version)).toBe("17");
    });

    it("says the agent reads what the team tried with the product tools", () => {
      for (const tool of ["list_goals", "list_hypotheses", "list_experiments", "list_documents", "get_document"]) expect(body(), tool).toContain(`\`${tool}\``);
      expect(body()).not.toContain("You cannot add a line to that record yourself");
    });

    it("says that the product holds what the team learned, and that no server memory does", () => {
      expect(body()).toContain("The product holds what the team learned");
      expect(body()).not.toMatch(/Your team has a memory|The server writes it/);
    });
  });

  /** No shipped skill names an outside product or the memory system. */
  it("name no outside product and no memory system", () => {
    for (const skill of shippedSkills()) for (const file of skill.files) expect(file.body.toLowerCase(), `${skill.slug}/${file.path}`).not.toMatch(/paperclip|hindsight/);
  });

  /**
   * `CLAUDE.md`: the product removed these things, so no skill and no entry says their words. A rule is a rule
   * and the organization is the organization. "The company" stays where it means a business outside the
   * organization: the business an opportunity is about, and the business an article speaks for.
   */
  describe("the words of things the product removed", () => {
    const REMOVED = /\b(guard-?rails?|chief of staff|org proposals?|work-?streams?|key results?|catalogues?|the company)\b/i;
    const ANOTHER_BUSINESS: Record<string, readonly string[]> = {
      "screening-an-opportunity-and-writing-the-memo": ["the company's own claim", "What the company does"],
      "writing-a-search-page": ["what the team or the company did"],
      "writing-an-article": ["what the team or the company did"],
    };

    it("are in no file of a shipped skill or of a skill of an entry", () => {
      for (const skill of [...shippedSkills(), ...allSolutionSkills()]) {
        for (const file of skill.files) {
          const text = (ANOTHER_BUSINESS[skill.slug] ?? []).reduce((body, phrase) => body.replaceAll(phrase, ""), `${skill.frontmatter.description}\n${file.body}`);
          expect(text.match(REMOVED)?.[0], `${skill.slug}/${file.path}`).toBeUndefined();
        }
      }
    });

    it("are in no text of an entry", () => {
      for (const solution of Object.values(SOLUTIONS)) expect(JSON.stringify(solution).match(REMOVED)?.[0], solution.key).toBeUndefined();
    });
  });

  /**
   * `CLAUDE.md`: a general skill names no domain. Every organization gets this set, so a trade skill here would
   * reach teams that do none of that work. A skill that teaches a trade lives under its solution instead.
   */
  it("name no domain", () => {
    for (const skill of shippedSkills()) {
      for (const file of skill.files) expect(file.body.toLowerCase(), `${skill.slug}/${file.path}`).not.toMatch(/youtube|subscriber|thumbnail|invoice/);
    }
  });

  /** B2: a plan, a task list and a hire name only tools the agent can reach. */
  it("tell the agent to name only a tool it can reach", () => {
    for (const slug of ["splitting-work-into-tasks", "hiring-an-agent"]) {
      const body = shippedSkills().find((candidate) => candidate.slug === slug)!.files[0]!.body;
      expect(body, slug).toContain("Name only a tool you can reach.");
      expect(body, slug).toContain("Tools you can reach");
      expect(body, slug).toContain("call `request_access` for it");
    }
  });
});

/**
 * P4.1: the skills one solution ships.
 *
 * These four teach a trade and name the trade, which is why they are not in the general catalog. They are read
 * only when somebody picks that solution.
 */
describe("a solution's own skills", () => {
  it("are the eight the YouTube solution declares, each parsing and named by its directory", () => {
    const skills = solutionSkills("run-a-youtube-channel");
    expect(skills.map((skill) => skill.slug)).toEqual(["designing-and-animating-a-video", "finding-the-channel-with-the-boss", "inspecting-a-video-before-it-goes-out", "researching-a-video-topic", "uploading-a-video", "what-is-normal-on-a-youtube-channel", "working-on-the-youtube-channel", "writing-and-reviewing-a-video-script"]);
    for (const skill of skills) {
      expect(skill.files[0]?.path).toBe("SKILL.md");
      expect(skill.frontmatter.description.length).toBeGreaterThan(20);
      // Nothing outside the general catalog may be required: these are installed on their own.
      expect(skill.frontmatter.requires, skill.slug).toEqual([]);
    }
    // The playbook carries a reference for each role and for each situation. The start of a channel moved to finding-the-channel-with-the-boss.
    const playbook = skills.find((skill) => skill.slug === "working-on-the-youtube-channel")!;
    expect(playbook.files.map((file) => file.path)).toEqual([
      "SKILL.md",
      "references/backing-up-a-published-video.md",
      "references/channel-file.md",
      "references/channel-registry.md",
      "references/choices-of-a-video.md",
      "references/packaging.md",
      "references/role-editor.md",
      "references/role-producer.md",
      "references/role-publisher.md",
      "references/role-researcher.md",
      "references/role-reviewer.md",
      "references/stages-of-a-video.md",
      "references/studio-readings.md",
    ]);
  });

  /**
   * 2026-11-30: `get_skill` gave every file of a skill in 1 result. A harness refused the 85,000 characters of the
   * playbook each time, so no role could read it. An agent now opens 1 file at a time from the folder of the skill.
   * `get_skill` now gives 1 file for each call, so an agent whose prompt gives no file reads 1 file with `path`.
   */
  it("keep each file small enough for an agent to open by itself, and send an agent to get_skill with the path of 1 file only when its prompt gives no file", () => {
    for (const skill of [...shippedSkills(), ...allSolutionSkills()]) for (const file of skill.files) expect(file.body.length, `${skill.slug}/${file.path}`).toBeLessThan(25_000);
    for (const slug of ["working-on-the-youtube-channel", "designing-and-animating-a-video"]) {
      const main = solutionSkills("run-a-youtube-channel").find((skill) => skill.slug === slug)!.files[0]!.body;
      expect(main.length, slug).toBeLessThan(12_000);
      expect(main, slug).toContain("Use `get_skill` only when your prompt gives no file for this skill. Give the slug of this skill and, in `path`, the path of the one file that you need.");
      expect(main, slug).not.toContain("every file of the skill in one result");
    }
    for (const role of Object.values(SOLUTIONS).find((solution) => solution.key === "run-a-youtube-channel")!.roles) expect(role.charter, role.key).not.toContain("get_skill");
  });

  /** Plan 2026-12-01, task 1.1: each stage of a video has its own skill. A role file keeps only what the role does across stages. */
  it("give each stage of a video its own skill, and keep the method of a stage out of the role files", () => {
    const skills = solutionSkills("run-a-youtube-channel");
    for (const slug of ["researching-a-video-topic", "writing-and-reviewing-a-video-script", "designing-and-animating-a-video", "uploading-a-video"]) {
      expect(skills.find((skill) => skill.slug === slug)!.frontmatter.description, slug).toMatch(/^Open this when your task is the (Fact sheet|Script|Build|Upload) stage of a video/);
    }
    const playbook = skills.find((skill) => skill.slug === "working-on-the-youtube-channel")!;
    const roleFile = (role: string) => playbook.files.find((file) => file.path === `references/role-${role}.md`)!.body;
    expect(roleFile("researcher")).not.toContain("Write a `fact-sheet` document");
    expect(roleFile("researcher")).toContain("`researching-a-video-topic`");
    expect(roleFile("publisher")).not.toContain("browser_upload");
    expect(roleFile("publisher")).toContain("`uploading-a-video`");
    expect(roleFile("editor")).not.toMatch(/## The (script|build) stage|## Your self-checks/);
    expect(roleFile("reviewer")).not.toMatch(/## The checks|## The decision/);
    expect(roleFile("producer")).not.toMatch(/## The script review|## The sign-off/);
    const build = skills.find((skill) => skill.slug === "designing-and-animating-a-video")!;
    expect(build.files.map((file) => file.path)).toEqual(expect.arrayContaining(["building-the-video.md", "reviewing-the-build.md"]));
    expect(build.files[0]!.body).toContain("`building-the-video.md` for the Editor, `reviewing-the-build.md` for the Reviewer and the Producer");
  });

  /** 2026-11-30: the Producer read its role file before its first task, and set up what the plan decides. */
  it("send the Producer to its first task until the plan is accepted", () => {
    const playbook = solutionSkills("run-a-youtube-channel").find((skill) => skill.slug === "working-on-the-youtube-channel")!;
    const fileOf = (path: string) => playbook.files.find((file) => file.path === path)!.body;
    // Plan 2026-12-01, task 1.4: the discovery with the boss comes before the plan.
    expect(fileOf("SKILL.md")).toContain("Until the boss accepts the plan, the Producer works through its getting-started tasks, starting with the discovery with the boss. It opens its file after that.");
    expect(fileOf("references/role-producer.md")).toContain("Set no promise and create no routine before the boss accepts the plan. Start no video before the pilot step, and no video but the pilot until the boss approves it going out.");
    // The Editor makes the samples of voice-and-look as plain files, and the Researcher the topics of the pilot.
    expect(fileOf("references/role-producer.md")).toContain("The samples are plain files, not videos: a work product of a video is refused before the pilot.");
    expect(fileOf("references/role-producer.md")).toContain("Give the Researcher a task that asks for a `ranked-topics` document");
    const editor = fileOf("references/role-editor.md");
    expect(editor).toContain("## Samples for the boss");
    for (const tool of ["flywheel-say --list-voices", "`imagegen`", "--no-voice", "hand_over"]) expect(editor, tool).toContain(tool);
    expect(fileOf("references/role-researcher.md")).toContain("When the Producer asks for topics, write a `ranked-topics` document on that task");
  });

  // Issue #9: on MYORGA-2 the lead sent a new question and left the replaced one open, and the boss answered it anyway.
  it("teach the agent to withdraw an open question that a new one replaces, or that a comment settles", () => {
    const asking = shippedSkills().find((candidate) => candidate.slug === "asking-the-person-to-answer-or-approve")!.files[0]!.body;
    expect(asking).toContain("Before you ask a question that replaces an open one, withdraw the open one with `withdraw_question`.");
    expect(asking).toContain("Withdraw each one that the comment answers or makes moot, and work from the comment.");
    const discovery = solutionSkills("run-a-youtube-channel").find((skill) => skill.slug === "finding-the-channel-with-the-boss")!.files[0]!.body;
    expect(discovery).toContain("Withdraw it with `withdraw_question` before you ask the next one");
    const tools = readFileSync(new URL("../../agent-mcp/src/catalog.ts", import.meta.url), "utf8");
    expect(tools).toContain('define({ name: "withdraw_question"');
  });

  // Issue #10: each card on MYORGA-2 carried about 200 words of research, reasons and view counts.
  it("teach the agent to keep a question's prompt to what it found, its recommendation and a line per link", () => {
    const asking = shippedSkills().find((candidate) => candidate.slug === "asking-the-person-to-answer-or-approve")!.files[0]!.body;
    expect(asking).toContain("Write one line on what you found, one line with your recommendation, and one line for each link you show.");
    expect(asking).toContain("The server refuses a prompt over 400 characters.");
    expect(asking).not.toMatch(/view count/i);
    const discovery = solutionSkills("run-a-youtube-channel").find((skill) => skill.slug === "finding-the-channel-with-the-boss")!.files[0]!.body;
    expect(discovery).toContain("## Keep each question short");
    expect(discovery).toContain("Do not give view counts, lengths or the reasons for your recommendation.");
    expect(discovery).not.toContain("At the start of each new question, say in a line or two what the last answers showed");
  });

  /**
   * Plan 2026-12-01, task 3.3: on a real run the team never found out what channel the boss wanted before it made
   * videos. The lead now finds the channel with the boss, one or two questions at a time, with a sample on each choice.
   * The skill replaces `references/starting-a-channel.md` of the playbook.
   */
  it("teach the lead to find the channel with the boss a little at a time, and ask at each checkpoint with the thing itself", () => {
    const skills = solutionSkills("run-a-youtube-channel");
    const discovery = skills.find((skill) => skill.slug === "finding-the-channel-with-the-boss")!;
    expect(discovery).toBeDefined();
    expect(String(discovery.frontmatter.version)).toBe("9");
    expect(discovery.frontmatter.description).toMatch(/^Open this when /);
    expect(discovery.files[0]!.body).toContain("That pick settles the choice. Do not follow it with which one the boss likes least, or with why.");
    expect(discovery.files[0]!.body).not.toContain("which one least");
    expect(discovery.files.map((file) => file.path)).toEqual(["SKILL.md", "references/writing-how-this-channel-does-it.md"]);
    const body = discovery.files[0]!.body;
    expect(body).toContain("Ask one or two questions at a time. Never send a list of questions.");
    expect(body).toContain("give the id it returns as the choice's `artifactId`");
    expect(body).toContain("The discovery ends when the boss confirms it.");
    expect(body).toContain("set `checkpoint` to the step's key on `ask_user_questions` or `request_approval`");
    expect(body).toContain("Ask the earlier ones without `checkpoint`, and mark only the last request.");
    expect(body).not.toContain("choice's description");
    // Issue #12: nothing waits on the name until the first upload. The lead picks a working name, and the Publisher asks the boss.
    expect(body).toContain("pick a working name and a handle yourself");
    expect(body).toContain("Do not ask the boss for a name in the discovery or before the north star.");
    expect(body).not.toContain("the boss picks its name next");
    expect(body).not.toMatch(/Offer the boss a few names/);
    expect(body.indexOf("## The name and the handle")).toBeGreaterThan(-1);
    const upload = skills.find((skill) => skill.slug === "uploading-a-video")!.files[0]!.body;
    const creating = upload.slice(upload.indexOf("## Creating the channel"));
    expect(creating).toContain("Ask the boss for the name before you create the channel");
    expect(creating).toContain("Ask with `ask_user_questions`: one question, one choice per name, each labelled with the name and its handle. The prompt is one line.");
    // Each field the skill names is in the schema of the tool the agent calls.
    const tools = readFileSync(new URL("../../agent-mcp/src/catalog.ts", import.meta.url), "utf8");
    const schemaOf = (name: string) => tools.split("\n").find((line) => line.includes(`define({ name: "${name}"`))!;
    const ask = schemaOf("ask_user_questions");
    expect(ask).toMatch(/options: z\.array\(z\.object\(\{[^}]*artifactId: Id\.optional\(\)/);
    expect(ask).toContain("attachments: Attachments.optional()");
    expect(schemaOf("request_approval")).toContain("attachments: Attachments.optional()");
    for (const name of ["ask_user_questions", "request_approval"]) expect(schemaOf(name), name).toContain("checkpoint: Checkpoint");
    for (const file of discovery.files) expect(file.body, file.path).not.toMatch(/```|e\.g\.|for example|\bcraft\b/i);
    const entry = Object.values(SOLUTIONS).find((solution) => solution.key === "run-a-youtube-channel")!;
    expect(entry.skills.find((skill) => skill.slug === "finding-the-channel-with-the-boss")?.roles).toEqual(["producer"]);
    expect(entry.roles.find((role) => role.key === "producer")!.lead).toBe(true);
    // The old file is gone, and nothing points to it.
    const playbook = skills.find((skill) => skill.slug === "working-on-the-youtube-channel")!;
    expect(playbook.files.map((file) => file.path)).not.toContain("references/starting-a-channel.md");
    for (const skill of skills) for (const file of skill.files) expect(file.body, `${skill.slug}/${file.path}`).not.toContain("starting-a-channel");
    expect(JSON.stringify(entry)).not.toContain("starting-a-channel");
    // Creating the channel is the Publisher's part, in the skill of the Upload stage.
    expect(skills.find((skill) => skill.slug === "uploading-a-video")!.files[0]!.body).toContain("## Creating the channel");
    expect(playbook.files.find((file) => file.path === "references/role-publisher.md")!.body).toContain("(`uploading-a-video`, Creating the channel)");
    // Issue #13: the stage-skill sections are the team's own work. Neither the discovery skill nor the Producer asks the boss to approve them.
    expect(body).toContain("A step whose task has no Checkpoint line is the team's own work: do it, and mark the task done.");
    expect(body).toContain("These sections are how the team works. The boss does not approve them.");
    expect(body).not.toContain("A section of a stage skill is its text.");
    const producer = playbook.files.find((file) => file.path === "references/role-producer.md")!.body;
    expect(producer).toContain("Do not ask the boss to approve those sections.");
  });

  /** The Boss's rule of 2026-11-12: the skills teach how to make a video. They hold no choice of the channel he runs. */
  it("hold no format, look or schedule of the channel the Boss runs", () => {
    for (const skill of solutionSkills("run-a-youtube-channel")) {
      for (const file of skill.files) {
        for (const choice of [/explainer/i, /short script/i, /fixed times/i, /business history/i, /generated genius/i, /\b\d{2}:\d{2}\b/]) {
          expect(file.body, `${skill.slug}/${file.path}`).not.toMatch(choice);
        }
      }
      expect(skill.frontmatter.description, skill.slug).not.toMatch(/explainer|short/i);
    }
  });

  it("do not collide with a general skill, and answer empty for a solution that ships none", () => {
    const general = new Set(shippedSkills().map((skill) => skill.slug));
    for (const skill of solutionSkills("run-a-youtube-channel")) expect(general.has(skill.slug), skill.slug).toBe(false);
    expect(solutionSkills("run-a-tv-channel")).toEqual([]);
    expect(solutionSkills("../../skills")).toEqual([]);
  });

  /**
   * P6.1: the solutions that ship a skill of their own, and the slugs each root holds. On 2026-11-11 the five entries
   * with a Writer and no craft skill got one each.
   */
  it("are the forty-two the seventeen solutions ship, each under its own solution", () => {
    const owned = (key: string) => solutionSkills(key).map((skill) => skill.slug);
    expect(owned("run-a-youtube-channel")).toEqual(["designing-and-animating-a-video", "finding-the-channel-with-the-boss", "inspecting-a-video-before-it-goes-out", "researching-a-video-topic", "uploading-a-video", "what-is-normal-on-a-youtube-channel", "working-on-the-youtube-channel", "writing-and-reviewing-a-video-script"]);
    expect(owned("automate-seo-strategy")).toEqual(["briefing-a-search-page", "checking-a-search-page-before-it-goes-out", "choosing-search-terms-from-evidence", "content-strategy", "drafting-a-search-page", "outlining-a-search-page", "publishing-a-search-page", "reviewing-a-search-page", "what-is-normal-in-search-traffic", "writing-a-comparison-page", "writing-a-search-page"]);
    expect(owned("turn-visitors-into-customers")).toEqual(["running-a-test-on-a-page", "what-is-normal-in-conversion"]);
    expect(owned("watch-competitors")).toEqual(["what-is-normal-in-watching-competitors", "writing-and-checking-a-battlecard"]);
    expect(owned("look-for-investment-opportunities")).toEqual(["screening-an-opportunity-and-writing-the-memo", "what-is-normal-in-investment-scouting"]);
    expect(owned("publish-long-form-content")).toEqual(["what-is-normal-in-long-form-content", "writing-an-article"]);
    expect(owned("write-and-send-the-newsletter")).toEqual(["what-is-normal-in-a-newsletter", "writing-a-newsletter-issue"]);
    expect(owned("distribute-content-on-social")).toEqual(["what-is-normal-in-distributing-content", "writing-a-channel-post-from-a-published-piece"]);
    expect(owned("run-social-media")).toEqual(["what-is-normal-in-social-media", "writing-a-social-post"]);
    expect(owned("get-recommended-in-ai-tools")).toEqual(["what-is-normal-in-ai-recommendations", "writing-a-page-that-ai-tools-quote"]);
    expect(owned("answer-support-tickets")).toEqual(["what-is-normal-in-support"]);
    expect(owned("book-qualified-meetings")).toEqual(["what-is-normal-in-booking-meetings"]);
    expect(owned("keep-documentation-up-to-date")).toEqual(["what-is-normal-in-documentation"]);
    expect(owned("onboard-new-employees")).toEqual(["what-is-normal-in-onboarding"]);
    expect(owned("order-to-cash")).toEqual(["what-is-normal-in-order-to-cash"]);
    expect(owned("process-vendor-invoices")).toEqual(["what-is-normal-in-vendor-invoices"]);
    expect(owned("screen-and-schedule-job-applicants")).toEqual(["what-is-normal-in-hiring"]);
    const general = new Set(shippedSkills().map((skill) => skill.slug));
    const keys = ["automate-seo-strategy", "turn-visitors-into-customers", "watch-competitors", "look-for-investment-opportunities", "publish-long-form-content", "write-and-send-the-newsletter", "distribute-content-on-social", "run-social-media", "get-recommended-in-ai-tools"];
    const builtIn = new Set(builtInOf(shippedSkills).map((skill) => skill.slug));
    for (const key of keys) {
      const here = new Set(owned(key));
      for (const skill of solutionSkills(key)) {
        expect(general.has(skill.slug), skill.slug).toBe(false);
        // A skill of an entry requires only a skill of the same entry or a built-in skill. A team has both.
        for (const required of skill.frontmatter.requires) expect(here.has(required) || builtIn.has(required), `${skill.slug} requires ${required}`).toBe(true);
        expect(skill.frontmatter.description.length, skill.slug).toBeGreaterThan(20);
      }
    }
  });
});

/** An entry ships knowledge and methods. One skill of each entry holds what is normal in its work, and the lead has it. */
describe("the skill of each entry that says what is normal in its work", () => {
  const entries = Object.values(SOLUTIONS).filter((solution) => solution.knowledge !== null);
  const bodyOf = (key: string, slug: string) => solutionSkills(key).find((skill) => skill.slug === slug)!.files[0]!.body;

  it("ships for every entry that gives one, says it is background, and holds the three parts the lead reads", () => {
    expect(entries).toHaveLength(17);
    for (const solution of entries) {
      const skill = solutionSkills(solution.key).find((candidate) => candidate.slug === solution.knowledge);
      expect(skill, solution.key).toBeDefined();
      expect(String(skill!.frontmatter.description), solution.key).toMatch(/^Open this when you lead /);
      const body = skill!.files[0]!.body;
      expect(body, solution.key).toMatch(/This is background for your research and your plan\. (None of it|Nothing here) is decided\./);
      expect(body, solution.key).not.toContain("\u2014");
    }
    for (const solution of entries.filter((entry) => !["run-a-youtube-channel", "automate-seo-strategy"].includes(entry.key))) {
      const body = bodyOf(solution.key, solution.knowledge!);
      for (const heading of ["## How the number usually breaks down", "## What a team usually does not know at the start, and where the answer shows", "## What good work usually looks like"]) expect(body, `${solution.key} ${heading}`).toContain(heading);
      expect(body.split("\n").some((line) => line.includes("\u00d7")), solution.key).toBe(true);
    }
  });

  /** 2026-11-30: seven entries set a pace at install. The skill says what pace is usual and how the lead finds the pace for this boss. */
  it.each([
    ["distribute-content-on-social", "A usual start is one post a day, with no more than three finished versions waiting to go out."],
    ["get-recommended-in-ai-tools", "A usual start is two source pages a month, with no more than two finished pages waiting to go out."],
    ["look-for-investment-opportunities", "A usual start is two businesses screened a week, with no more than four memos waiting to be read."],
    ["publish-long-form-content", "A usual start is three pieces a month, with no more than two finished pieces waiting to go out."],
    ["run-social-media", "A usual start is three slots a day, with no more than six finished posts waiting to go out."],
    ["watch-competitors", "how often the competitors on the list change"],
    ["write-and-send-the-newsletter", "A usual start is one issue a week, with no more than two finished issues waiting to go out."],
  ] as const)("%s: the skill gives the usual pace as background, and the lead proposes the pace in the plan", (key, usual) => {
    const skill = solutionSkills(key).find((candidate) => candidate.slug === SOLUTIONS[key]!.knowledge)!;
    expect(String(skill.frontmatter.version)).toBe(key === "watch-competitors" ? "3" : "2");
    const body = skill.files[0]!.body;
    const pace = body.slice(body.indexOf("## The pace"), body.indexOf("## What a team usually does not know at the start"));
    expect(pace).toMatch(/^## The pace\n\nNo pace is right for every /);
    expect(pace).toContain(usual);
    expect(pace).toContain("Work out the pace for this boss from ");
    expect(pace).toContain("Propose the pace in the plan, with its reason. After the boss accepts the plan, set the promise with `set_cadence` from the pace of the plan.");
    expect(body.replace(pace, "")).not.toMatch(/\b(one|two|three|2|3) (a|slots a|pieces a|source pages a|businesses screened each) (day|week|month)\b|every week/i);
  });

  it.each([
    ["run-a-youtube-channel", "what-is-normal-on-a-youtube-channel", ["Shown.", "Clicked.", "Watched.", "Came back."]],
    ["automate-seo-strategy", "what-is-normal-in-search-traffic", ["Indexed.", "Shown.", "Clicked.", "Converted."]],
  ] as const)("%s: the skill gives the steps between the work and the result, says to start narrow, and gives a source for each figure", (key, slug, steps) => {
    const body = bodyOf(key, slug);
    for (const heading of ["## The team and the flow are suggestions", "## What numbers are normal", "## Start narrow", "## What tends to work, and why", "## How to find what works for this boss"]) expect(body, heading).toContain(heading);
    steps.forEach((step, index) => expect(body, step).toContain(`${index + 1}. ${step}`));
    for (const tool of ["`declare_measure`", "`add_stage`", "`remove_stage`", "`create_routine`", "`propose_hypothesis`"]) expect(body, tool).toContain(tool);
    expect(body).toContain("Hire the roles your strategy needs, in the order it needs them.");
    // A paragraph or a list item with a percentage says where the figure comes from, in itself or in the paragraph after it.
    const blocks = body.split(/\n\n+/);
    blocks.forEach((block, index) => {
      for (const item of block.split("\n").filter((line) => /\d(\.\d+)?%/.test(line))) {
        const sourced = item.includes("Where this comes from:") || block.includes("Where this comes from:") || (blocks[index + 1] ?? "").startsWith("Where this comes from:");
        expect(sourced, item.slice(0, 80)).toBe(true);
      }
    });
    expect(body.match(/Where this comes from:/g)!.length).toBeGreaterThan(15);
  });

  /** 2026-11-30: a lead said that the saved login opened a different channel, and asked the boss for a new sign-in. */
  it("run-a-youtube-channel: the skill says that one sign-in can manage several channels, with a source for each fact", () => {
    const body = bodyOf("run-a-youtube-channel", "what-is-normal-on-a-youtube-channel");
    const section = body.slice(body.indexOf("## One sign-in can manage several channels"), body.indexOf("## How to find what works for this boss"));
    const facts = section.split("\n").filter((line) => line.startsWith("- "));
    expect(facts.length).toBeGreaterThan(4);
    for (const fact of facts) expect(fact, fact.slice(0, 80)).toMatch(/Where this comes from: .*https:\/\/(support\.google\.com\/youtube\/answer\/\d+|developers\.google\.com\/youtube\/)/);
    for (const phrase of ["Switch account", "studio.youtube.com", "`browser_profiles`", "Compare the channel in the top right corner with the handle the boss gave."]) expect(section, phrase).toContain(phrase);
    expect(section).toContain("Ask the boss about the sign-in only when the list doesn't hold the boss's channel.");
  });

  it("the charter of no lead repeats it", () => {
    for (const solution of entries) for (const role of solution.roles) expect(role.charter, `${solution.key}/${role.key}`).not.toContain("What is normal in this work");
  });
});

/** Memory that learns, L1: on 2026-11-19 to 11-21 the person gave rules that some catalog lines contradicted. A new organization must not get those lines. */
describe("the catalog lines the boss's rules replaced", () => {
  const everyFile = () => readdirSync(new URL("../solutions", import.meta.url)).flatMap((key) => solutionSkills(key).flatMap((skill) => skill.files.map((file) => ({ where: `${key}/${skill.slug}/${file.path}`, body: file.body }))));

  it("never tell a writer to say where a competitor or another option is stronger", () => {
    for (const file of everyFile()) expect(file.body, file.where).not.toMatch(/where (a|the|another) (competitor|other option|option) is stronger/);
  });

  /**
   * Plan 2026-12-01, task 1.4: the style rules document held every decision of the channel, and every role read all of
   * it. Each decision now lives in the section "How this channel does it" of the skill of its stage, and the study
   * behind it in the `channel-study` document. "House style rules" in the script skill means the writing rules of the
   * organization, so it stays.
   */
  it("send no decision of the channel to the style rules", () => {
    for (const skill of solutionSkills("run-a-youtube-channel")) {
      for (const file of skill.files) {
        const text = file.body.replaceAll("house style rules", "");
        expect(text, `${skill.slug}/${file.path}`).not.toMatch(/style[- ]rules/i);
      }
    }
    const playbook = solutionSkills("run-a-youtube-channel").find((skill) => skill.slug === "working-on-the-youtube-channel")!;
    expect(playbook.files[0]!.body).toContain("The `channel-study` document holds the reason behind each line");
    const editor = playbook.files.find((file) => file.path === "references/role-editor.md")!.body;
    expect(editor).toContain("Write it from the section \"How this channel does it\" of `designing-and-animating-a-video`");
  });

  it("set no fixed cap on the narration pace, and let the story set the length", () => {
    const script = solutionSkills("run-a-youtube-channel").find((skill) => skill.slug === "writing-and-reviewing-a-video-script")!;
    const body = script.files[0]!.body;
    expect(body).not.toContain("2.6 is the cap");
    expect(body).not.toContain("Count the words from the planned length");
    expect(body).toContain("The story sets the length.");
    expect(body).toContain("Never swap plain words for jargon to fit a length.");
  });

  /**
   * Plan 2026-12-01, task 1.2: the boss sent back about ten scripts. The skill told the Editor that "You'd think X. But Y."
   * was the strongest shape and listed a twist ending, and the boss's notes were about a twist that never came and an
   * ending that read as slop. The skill now leaves the shape, the opening and the ending to the channel.
   */
  it("leave the shape, the opening and the ending of a script to the channel, and keep the shapes in a reference file", () => {
    const script = solutionSkills("run-a-youtube-channel").find((skill) => skill.slug === "writing-and-reviewing-a-video-script")!;
    expect(String(script.frontmatter.version)).toBe("13");
    const body = script.files[0]!.body;
    const section = body.slice(body.indexOf("## How this channel does it"), body.indexOf("## The Script stage"));
    const headings = ["### The shape", "### The opening", "### The ending", "### The words the channel uses and never uses", "### The length", "### The humour"];
    expect(section.match(/^### .*$/gm)).toEqual(headings);
    // Each heading is empty: the team writes it for its channel.
    for (const [index, heading] of headings.entries()) {
      const after = section.slice(section.indexOf(heading) + heading.length, index + 1 < headings.length ? section.indexOf(headings[index + 1]!) : undefined);
      expect(after.trim(), heading).toBe("");
    }
    expect(section).toContain("The team writes this section for its channel during setup, from what it learned with the boss.");
    expect(section).toContain("Until this section is written, ask the lead. Do not pick a shape yourself.");
    expect(section).toContain("When this section and `references/shapes-of-a-video.md` disagree, this section wins.");
    const shapes = script.files.find((file) => file.path === "references/shapes-of-a-video.md")!;
    expect(shapes).toBeDefined();
    for (const [where, text] of [["SKILL.md", body], [shapes.path, shapes.body]] as const) {
      for (const line of text.split("\n")) {
        expect(line, `${where}: ${line.slice(0, 80)}`).not.toMatch(/strongest|choose one/i);
        expect(line, `${where}: ${line.slice(0, 80)}`).not.toMatch(/\bdefault\b.*\b(shape|hook|opening|turn|ending)s?\b|\b(shape|hook|opening|turn|ending)s?\b.*\bdefault\b/i);
      }
    }
    expect(body).not.toContain("You'd think X. But Y.");
    expect(shapes.body).not.toContain("You'd think");
    expect(shapes.body).toContain("How this channel does it");
    // Scope holds for any channel, so it stays in SKILL.md and is no option in the reference.
    expect(body).toContain("A short video answers one question with at most two ideas.");
    expect(body).toContain("A long video gets one question per chapter.");
    expect(shapes.body).not.toContain("One question for the whole video.");
  });

  /** Plan 2026-12-01, task 1.3: the other three stage skills get the same section, empty until the team writes it. */
  it.each([
    ["researching-a-video-topic", "3", "## Write the fact sheet", ["### How deep the research goes", "### The sources the channel trusts", "### How many claims a video carries"], "Do not pick how deep to go yourself."],
    ["designing-and-animating-a-video", "17", "## The Build stage", ["### The look", "### The voice", "### The pace", "### The captions", "### The sound"], "Do not pick a look yourself."],
    ["uploading-a-video", "10", "## Upload as Private", ["### The title", "### The description", "### The thumbnail", "### When it goes public"], "Do not pick a time to go public yourself."],
  ] as const)("%s: leave the choices of the stage to the channel, in an empty section the team writes", (slug, version, next, headings, ask) => {
    const skill = solutionSkills("run-a-youtube-channel").find((candidate) => candidate.slug === slug)!;
    expect(String(skill.frontmatter.version)).toBe(version);
    const body = skill.files[0]!.body;
    expect(body.indexOf("## How this channel does it")).toBeGreaterThan(-1);
    const section = body.slice(body.indexOf("## How this channel does it"), body.indexOf(next));
    expect(section.match(/^### .*$/gm)).toEqual(headings);
    for (const [index, heading] of headings.entries()) {
      const after = section.slice(section.indexOf(heading) + heading.length, index + 1 < headings.length ? section.indexOf(headings[index + 1]!) : undefined);
      expect(after.trim(), heading).toBe("");
    }
    expect(section).toContain("The team writes this section for its channel during setup, from what it learned with the boss.");
    expect(section).toContain(ask);
    expect(section).toMatch(/Until (this section|"When it goes public") is written, ask the lead\./);
  });

  /** Review of task 1.3: the Publisher posts the packaging and waits on nobody for it. The Editor writes it by the Upload section. The Producer answers for every stage. */
  it("send the packaging through the Editor by the Upload section, and let the Producer answer for any stage until its section is written", () => {
    const skills = solutionSkills("run-a-youtube-channel");
    const upload = skills.find((candidate) => candidate.slug === "uploading-a-video")!.files[0]!.body;
    expect(upload).toContain("The title, the description and the thumbnail arrive in the approved packaging.");
    expect(upload).not.toContain("Do not pick a title");
    expect(upload).toContain("When the channel's captions are burned into the video, upload no caption file.");
    const playbook = skills.find((candidate) => candidate.slug === "working-on-the-youtube-channel")!;
    const fileOf = (path: string) => playbook.files.find((file) => file.path === path)!.body;
    expect(fileOf("references/packaging.md")).toContain("read it with `get_skill` and the slug `uploading-a-video`");
    expect(fileOf("references/role-producer.md")).toContain("Until it is written, any role in that stage asks the lead about what the section covers.");
    const build = skills.find((candidate) => candidate.slug === "designing-and-animating-a-video")!;
    const buildFile = (path: string) => build.files.find((file) => file.path === path)!.body;
    expect(buildFile("SKILL.md")).toContain("When this section and the lists in this file,");
    expect(buildFile("SKILL.md")).not.toContain("Five or six beats suit");
    expect(buildFile("sound-and-music.md")).not.toContain("Density: in a Short about one cue a second");
    expect(buildFile("sound-and-music.md")).not.toContain("This is the\n  default");
    expect(buildFile("reviewing-the-build.md")).toContain("Until the section is written, judge against the brief and what the lead decided.");
  });

  /** The look files, the pace and the review stay references. The section decides, and wins where they disagree. */
  it("keep the look files as references the Build section wins over, and give no fixed look or pace", () => {
    const build = solutionSkills("run-a-youtube-channel").find((candidate) => candidate.slug === "designing-and-animating-a-video")!;
    const fileOf = (path: string) => build.files.find((file) => file.path === path)!.body;
    expect(fileOf("SKILL.md")).toContain("the look files (`styles.md` and the `looks-*.md` files), `motion-and-camera.md` or `sound-and-music.md` disagree, this section wins.");
    expect(fileOf("SKILL.md")).toContain('2. Take the look from "How this channel does it".');
    expect(fileOf("SKILL.md")).not.toContain("Something new every 2 to 4 seconds");
    expect(fileOf("styles.md")).toContain('The look is the channel\'s choice, in "How this channel does it"');
    expect(fileOf("styles.md")).not.toContain("Change the look between videos");
    expect(fileOf("motion-and-camera.md")).not.toContain("- Long-form: something new every 2 to 4 s");
    expect(fileOf("reviewing-the-build.md")).not.toContain("a default voice");
    expect(fileOf("reviewing-the-build.md")).toContain("Never send a video back for a choice the section leaves open.");
  });

  /** The Editor reads the engine's guide before its first build. It must not hand the Editor a shape either. */
  it("keep the contrast template and the shape list out of the video engine's guide", () => {
    const guide = readFileSync(new URL("../../media-toolkit/video-engine/AGENT_GUIDE.md", import.meta.url), "utf8");
    expect(guide).not.toContain("You'd think");
    expect(guide).not.toMatch(/\bcraft\b/);
    expect(guide).toContain("How this channel");
  });

  it("tell a comparison to put our product first and to compare a figure only on the same metric", () => {
    const competitorPages = solutionSkills("automate-seo-strategy").find((skill) => skill.slug === "writing-a-comparison-page")!.files[0]!.body;
    expect(competitorPages).toContain("Never make a competitor look better than our product.");
    expect(competitorPages).not.toContain("Say plainly where our product is weak.");
    const pageChecks = solutionSkills("automate-seo-strategy").find((skill) => skill.slug === "checking-a-search-page-before-it-goes-out")!.files[0]!.body;
    expect(pageChecks).toContain("Never show a competitor ahead of our product.");
  });
});

/** Teams that test: research splits the brand from the rest and reads the competitors' pages. It gives no sample output. */
describe("choosing-search-terms-from-evidence", () => {
  const skill = () => solutionSkills("automate-seo-strategy").find((entry) => entry.slug === "choosing-search-terms-from-evidence")!;

  it("is version 5 and has a section for the brand split and one for the competitors' pages", () => {
    expect(skill().frontmatter.version).toBe("5");
    const body = skill().files[0]!.body;
    expect(body).toContain("## Split the brand from the rest");
    expect(body).toContain("## Read what the competitors win");
  });

  /** The SEO run wrote pages with no brief. The skill of the Brief stage reads the first page of results first, and the brief goes in the deliverable. */
  it("leaves the brief to the skill of the Brief stage, which reads the first page of results into the deliverable document", () => {
    const brief = solutionSkills("automate-seo-strategy").find((entry) => entry.slug === "briefing-a-search-page")!.files[0]!.body;
    expect(brief).toContain("Read the results on the first page for the page's term.");
    expect(brief).toContain("deliverable document");
  });

  it("gives no sample output", () => {
    expect(skill().files[0]!.body).not.toMatch(/```|^\s*\|.*\|\s*$|for instance|e\.g\./im);
  });
});

/**
 * The SEO run on the VM rewrote two posts that already got search traffic, chose them before its research came
 * back, and had no strategy. The strategy skill starts from the research and says what a strategy has to settle. It
 * fixes no weight, count or pace: the lead finds each one for its site.
 */
describe("content-strategy", () => {
  const skill = () => solutionSkills("automate-seo-strategy").find((entry) => entry.slug === "content-strategy")!;

  it("is version 8 and has a section for each part of a strategy", () => {
    expect(skill().frontmatter.version).toBe("8");
    const body = skill().files[0]!.body;
    for (const heading of ["Do the research first", "What the strategy has to settle", "Searchable and shareable", "Choose the pillars", "Map each topic to a buyer stage", "Give each topic a content type", "Put the topics in order", "Decide how far ahead to plan", "Decide what happens to the pages the site has", "Decide the pace", "Plan the links", "Choose the numbers", "Keep the strategy current"]) {
      expect(body, heading).toContain(`## ${heading}`);
    }
  });

  it("asks for a reason from the numbers before a page that wins clicks changes", () => {
    const body = skill().files[0]!.body;
    expect(body).toContain("So a change to such a page needs a reason from the numbers.");
    expect(body).toContain("Before any change, record the page's clicks and its position for each of its terms");
  });

  it("fixes no weight, no count of pillars and no pace", () => {
    const body = skill().files[0]!.body;
    expect(body).not.toMatch(/\d+%|3 to 5 pillars|12 topics|Tier \d/);
    expect(body).toContain("Decide how you weigh the four before you look at any one topic");
    expect(body).toContain("Start narrow.");
    expect(body).toContain("No pace is right for every site.");
  });

  it("maps each topic to one of the four buyer stages", () => {
    const body = skill().files[0]!.body;
    for (const stage of ["- Awareness:", "- Consideration:", "- Decision:", "- Implementation:"]) expect(body, stage).toContain(stage);
  });

  it("gives no sample output", () => {
    expect(skill().files[0]!.body).not.toMatch(/```|^\s*\|.*\|\s*$|for instance|e\.g\./im);
  });
});

/** The four page formats for comparison terms, with the facts from one fact sheet per competitor. */
describe("writing-a-comparison-page", () => {
  const skill = () => solutionSkills("automate-seo-strategy").find((entry) => entry.slug === "writing-a-comparison-page")!;

  it("is version 4 and has a section for each format and for the facts about a competitor", () => {
    expect(skill().frontmatter.version).toBe("4");
    const body = skill().files[0]!.body;
    for (const heading of ["Which page for which term", "One alternative", "Many alternatives", "Ours against one competitor", "Two competitors", "What every comparison page has", "Facts about a competitor"]) {
      expect(body, heading).toContain(`## ${heading}`);
    }
  });

  it("gives no sample output", () => {
    expect(skill().files[0]!.body).not.toMatch(/```|^\s*\|.*\|\s*$|for instance|e\.g\./im);
  });
});

/** Teams that test: the rules each search page meets before it goes out. It gives no sample output. */
describe("checking-a-search-page-before-it-goes-out", () => {
  const skill = () => solutionSkills("automate-seo-strategy").find((entry) => entry.slug === "checking-a-search-page-before-it-goes-out")!;

  it("is version 4 and has a section for each check", () => {
    expect(skill().frontmatter.version).toBe("4");
    const body = skill().files[0]!.body;
    for (const heading of ["Where the search term goes", "The title and the description", "Links inside the site", "Links out", "Pages that compare", "Check before you pass"]) {
      expect(body, heading).toContain(`## ${heading}`);
    }
  });

  it("takes each count from the brief, the outline and the style guide", () => {
    const body = skill().files[0]!.body;
    expect(body).not.toMatch(/\b\d+ (to|words|characters|percent)\b|\b(two|three|four|five) (or|to)\b/);
    expect(body).toContain("Do not count how often the term appears.");
  });

  it("gives no sample output", () => {
    expect(skill().files[0]!.body).not.toMatch(/```|^\s*\|.*\|\s*$|for instance|e\.g\./im);
  });
});

/**
 * The SEO run of 2026-11-11: the Writer had one sentence of method, and the article read like a fact sheet. The skill
 * holds the writing method of the seomachine /write command. It gives no sample output.
 *
 * The run of 2026-11-12 (MYORGA-208): the article said "we", argued no message, labelled each story as an
 * illustration, and put its first product link near word 1,900. Version 2 asks for the first person, the core message
 * with its proof, no hedges and an early product call to action. Version 4 takes the length, the sections and each
 * count from the brief and the outline.
 */
describe("writing-a-search-page", () => {
  const skill = () => solutionSkills("automate-seo-strategy").find((entry) => entry.slug === "writing-a-search-page")!;

  it("is version 4 and has a section for each step of the method", () => {
    expect(skill().frontmatter.version).toBe("4");
    const body = skill().files[0]!.body;
    for (const heading of ["Read before you write", "The voice", "The opening", "The sections", "Short stories", "Calls to action", "Sources", "Questions and the close", "Write one section at a time", "Score the page before review"]) {
      expect(body, heading).toContain(`## ${heading}`);
    }
  });

  it("bans the generic openings and asks for a hook, the three moves, stories and calls to action", () => {
    const body = skill().files[0]!.body;
    for (const rule of ["Never open with the product or category name followed by \"is\"", "Agree.", "Promise.", "Preview.", "Put short stories in the page.", "Put the first one early."]) {
      expect(body, rule).toContain(rule);
    }
  });

  it("asks for the first person, the core message with its proof, no hedges and no story labels", () => {
    const body = skill().files[0]!.body;
    for (const rule of ["Use \"I\" for what that person did", "Argue the core message of the style guide", "Do not hedge.", "Do not add a line that says the story is an illustration", "A link to another", "Take the length from the brief.", "do not write to a word count", "Do not\nrepeat the term to reach a count.", "Do not repeat an answer that a section already gives"]) {
      expect(body, rule).toContain(rule);
    }
  });

  it("keeps the date read off the page and leaves out a claim it cannot back", () => {
    const body = skill().files[0]!.body;
    expect(body).toContain("Keep the date read in the fact sheet, not on the page.");
    expect(body).toContain("Do not write that you did not verify a claim.");
  });

  it("gives no sample output", () => {
    expect(skill().files[0]!.body).not.toMatch(/```|^\s*\|.*\|\s*$|for instance|e\.g\./im);
  });
});

/** The method of a craft skill: a heading per section, a rule per key fault, and no sample output an agent could copy. */
function craftSkill(key: string, slug: string) {
  return () => solutionSkills(key).find((entry) => entry.slug === slug)!;
}

/**
 * 2026-11-11: the long-form Writer had one sentence of method, as the SEO Writer did. The SEO and long-form entries can
 * share one team, and a team holds one skill per slug. So the long-form entry ships the writing-a-search-page method under its
 * own slug, with the documents of its own entry.
 */
describe("writing-an-article", () => {
  const skill = craftSkill("publish-long-form-content", "writing-an-article");

  it("is version 3 and has a section for each step of the method", () => {
    expect(skill().frontmatter.version).toBe("3");
    const body = skill().files[0]!.body;
    for (const heading of ["Read before you write", "The voice", "The opening", "The sections", "Short stories", "Calls to action", "Sources", "Questions and the close", "Write one section at a time", "Score the article before review"]) {
      expect(body, heading).toContain(`## ${heading}`);
    }
  });

  it("bans the generic openings and asks for a hook, the three moves, stories and calls to action", () => {
    const body = skill().files[0]!.body;
    for (const rule of ["Never open with the product or category name followed by \"is\"", "Agree.", "Promise.", "Preview.", "two or three short stories", "Put the first one within\nthe first 500 words"]) {
      expect(body, rule).toContain(rule);
    }
  });

  it("asks for the first person, the core message with its proof, no hedges and no story labels", () => {
    const body = skill().files[0]!.body;
    for (const rule of ["Use \"I\" for what that person did", "Argue the core message of the style guide", "Do not hedge.", "Do not add a line that says the story is an illustration", "A link to another", "2,000 words or more", "1 to 2 percent", "three to five pages of the site", "Do not repeat an answer that a section already gives"]) {
      expect(body, rule).toContain(rule);
    }
  });

  it("reads the topic list and names no document the entry does not have", () => {
    const body = skill().files[0]!.body;
    expect(body).toContain("The entry for this topic in the topic list");
    expect(body).not.toMatch(/link map|fact sheet of|page checks|content strategy/i);
  });

  it("gives no sample output", () => {
    expect(skill().files[0]!.body).not.toMatch(/```|^\s*\|.*\|\s*$|for instance|e\.g\.|\u2014/im);
  });
});

/** 2026-11-11: the newsletter Writer had a subject line rule and nothing else. */
describe("writing-a-newsletter-issue", () => {
  const skill = craftSkill("write-and-send-the-newsletter", "writing-a-newsletter-issue");

  it("is version 1 and has a section for each step of the method", () => {
    expect(skill().frontmatter.version).toBe("1");
    const body = skill().files[0]!.body;
    for (const heading of ["Read before you write", "The voice", "The subject line and the preview text", "The opening", "The sections", "Specifics", "The call to action", "Links and sources", "Write and edit", "Score the issue before review"]) {
      expect(body, heading).toContain(`## ${heading}`);
    }
  });

  it("writes the subject line last, carries one idea and asks for one act", () => {
    const body = skill().files[0]!.body;
    for (const rule of ["Write the subject line and the preview text last", "One issue carries one main idea.", "Give the issue one main call to action", "Never open with an apology"]) {
      expect(body, rule).toContain(rule);
    }
  });

  it("leaves the list to the Editor", () => {
    expect(skill().files[0]!.body).toContain("Do not add or remove anybody from the list.");
  });

  it("gives no sample output", () => {
    expect(skill().files[0]!.body).not.toMatch(/```|^\s*\|.*\|\s*$|for instance|e\.g\.|\u2014/im);
  });
});

/** 2026-11-11: the distribution Writer had one sentence of method for each version. */
describe("writing-a-channel-post-from-a-published-piece", () => {
  const skill = craftSkill("distribute-content-on-social", "writing-a-channel-post-from-a-published-piece");

  it("is version 3 and has a section for each step of the method", () => {
    expect(skill().frontmatter.version).toBe("3");
    const body = skill().files[0]!.body;
    for (const heading of ["Read before you write", "Choose the point", "The voice", "The hook", "Give value in the post", "The link and the call to action", "Specifics and sources", "Write and edit", "Score the version before review"]) {
      expect(body, heading).toContain(`## ${heading}`);
    }
  });

  it("takes one point from the piece and adds no claim the piece does not make", () => {
    const body = skill().files[0]!.body;
    for (const rule of ["Take one point from the piece.", "Do not add a claim, a figure or a promise that the piece does not make.", "Never open with \"New post\""]) {
      expect(body, rule).toContain(rule);
    }
  });

  it("gives the point in the post before the link", () => {
    expect(skill().files[0]!.body).toContain("The version gives the reader something before the link.");
  });

  it("gives no sample output", () => {
    expect(skill().files[0]!.body).not.toMatch(/```|^\s*\|.*\|\s*$|for instance|e\.g\.|\u2014/im);
  });
});

/** 2026-11-11: the social Writers had one rule: say one thing. */
describe("writing-a-social-post", () => {
  const skill = craftSkill("run-social-media", "writing-a-social-post");

  it("is version 3 and has a section for each step of the method", () => {
    expect(skill().frontmatter.version).toBe("3");
    const body = skill().files[0]!.body;
    for (const heading of ["Read before you write", "The voice", "The hook", "One idea, in the form the network uses", "Specifics", "The call to action", "The picture", "Links and sources", "Write and edit", "Score the post before review"]) {
      expect(body, heading).toContain(`## ${heading}`);
    }
  });

  it("writes the hook to stand alone, says one thing and takes the limits from the voice guide", () => {
    const body = skill().files[0]!.body;
    for (const rule of ["Write\nthe first line so it stands alone.", "Say one thing per post.", "Never open with \"Excited to announce\"", "Read the section for this network in the voice guide for the\ncharacter limit"]) {
      expect(body, rule).toContain(rule);
    }
  });

  it("sends a customer, an unpublished price or a complaint to the Planner", () => {
    expect(skill().files[0]!.body).toContain("Do not name a customer, quote a price we have not published or answer a complaint.");
  });

  it("gives no sample output", () => {
    expect(skill().files[0]!.body).not.toMatch(/```|^\s*\|.*\|\s*$|for instance|e\.g\.|\u2014/im);
  });
});

/** 2026-11-11: the source page Writer had four sentences of method, and the Researcher none for the notes. */
describe("writing-a-page-that-ai-tools-quote", () => {
  const skill = craftSkill("get-recommended-in-ai-tools", "writing-a-page-that-ai-tools-quote");

  it("is version 4 and has a section for each step of the method", () => {
    expect(skill().frontmatter.version).toBe("4");
    const body = skill().files[0]!.body;
    for (const heading of ["Read before you write", "What the Researcher's notes give", "The voice", "The direct answer", "Sections that stand alone", "Facts the cited sources leave out", "Sources and the date", "The call to action", "Write and edit", "Score the page before review"]) {
      expect(body, heading).toContain(`## ${heading}`);
    }
  });

  it("answers first, makes each section stand alone and adds what the cited sources leave out", () => {
    const body = skill().files[0]!.body;
    for (const rule of ["Answer it in the first two\nsentences.", "Write each section so it makes sense on its own.", "Add at least one thing they do not have", "Do not invent a figure, a test or a customer."]) {
      expect(body, rule).toContain(rule);
    }
  });

  it("reports only what an answer showed", () => {
    expect(skill().files[0]!.body).toContain("Do not guess why a tool cites a source.");
  });

  it("gives no sample output", () => {
    expect(skill().files[0]!.body).not.toMatch(/```|^\s*\|.*\|\s*$|for instance|e\.g\.|\u2014/im);
  });
});

/**
 * Run three: the Flywheel cards summed up a pricing page. A good card opens with the buyer's decision and says
 * where we lose. The skill names the parts and their order. It holds no card an agent could copy.
 */
describe("writing-and-checking-a-battlecard", () => {
  const body = () => solutionSkills("watch-competitors").find((skill) => skill.slug === "writing-and-checking-a-battlecard")!.files[0]!.body;

  it("requires evidence without forcing a particular finding", () => {
    expect(body()).toContain("Give the evidence in the same way");
    expect(body()).not.toContain("A card with no losses is not finished");
  });

  it("names the parts of a card in order, from the buyer's decision to what to test", () => {
    const parts = ["## 1. The decision a buyer makes", "## 2. Questions that find the buyer's side", "## 3. Where we win", "## 4. Where we lose", "## 5. Objections a seller will hear", "## 6. What to test before you believe either side"];
    const at = parts.map((part) => body().indexOf(part));
    for (const [index, position] of at.entries()) expect(position, parts[index]).toBeGreaterThan(-1);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
  });

  it("says to label a judgment as a judgment", () => {
    expect(body()).toMatch(/label (it|each one|a judgment) as a judgment/i);
  });

  /** Run six: the Zep card went out with the team's sign-off notes at its end. */
  it("keeps the team's notes off the card", () => {
    expect(body()).toContain("## What stays off the card");
    expect(body()).toMatch(/comment or a document/);
  });

  it("is version 5", () => {
    expect(String(solutionSkills("watch-competitors").find((skill) => skill.slug === "writing-and-checking-a-battlecard")!.frontmatter.version)).toBe("6");
  });

  /** Run seven, fault N6: the Zep and Letta objections were unlabelled "Buyer:" lines that read as recorded statements. */
  it("labels each objection as an objection, with its answer and its source", () => {
    expect(body()).toContain("Label each one as an objection.");
    expect(body()).toContain("Give each objection its answer and the source of the answer.");
    expect(body()).toContain("An objection is a thing a buyer may say. Never write it as a thing a buyer said.");
  });

  /** Run seven, card quality: a win holds when it names the edition each claim is about. */
  it("teaches the edition check", () => {
    expect(body()).toContain("## Which edition a claim is about");
    expect(body()).toContain("Qualify each win and each loss by edition.");
  });

  it("leads a win and a loss with a capability, and uses price only when price decides", () => {
    expect(body()).toContain("Lead each win and each loss with a capability when the sources support one.");
    expect(body()).toContain("Use price only when price decides the choice.");
  });

  it("asks for discovery questions, states the limits once, and keeps the card dense", () => {
    expect(body()).toContain("Write the questions a seller asks to find which side of the choice the buyer is on.");
    expect(body()).toContain("State the limits of the card once.");
    expect(body()).toContain("Delete a sentence that adds no fact and no source.");
  });

  it("states a gap once, briefly, and never as the win", () => {
    expect(body()).toContain("State a gap once, in one sentence. A gap is never a win.");
    expect(body()).not.toContain("A named gap is more useful than a guess.");
  });

  it("sends the research to the documentation of both products", () => {
    expect(body()).toContain("Read the documentation of both products on the capabilities the buyer chooses between.");
  });

  it("holds no sample card", () => {
    expect(body()).not.toMatch(/```|^\s*\|.*\|\s*$|example|for instance|such as/im);
  });
});

/**
 * P4.1 made a declared skill a hard failure: `instantiate()` resolves a slug in the general catalog and then
 * in the solution's own root, and a slug neither holds stops the pick.
 *
 * So every SKILLS line of every solution is checked here, before a person presses the button. A role promised
 * nine skills and hired with eight is an agent that cannot do its job.
 */
describe("every skill a solution declares", () => {
  it("is in the general catalog or in that solution's own root", () => {
    const general = new Set(shippedSkills().map((skill) => skill.slug));
    for (const solution of Object.values(SOLUTIONS)) {
      const own = new Set(solutionSkills(solution.key).map((skill) => skill.slug));
      for (const declared of solution.skills) {
        expect(general.has(declared.slug) || own.has(declared.slug), `${solution.key} declares ${declared.slug}`).toBe(true);
      }
    }
  });

  /** The largest entry declares twenty. The schema allows forty. */
  it("goes to at least one role, and each entry declares between five and twenty", () => {
    for (const solution of Object.values(SOLUTIONS)) {
      expect(solution.skills.length, solution.key).toBeGreaterThanOrEqual(5);
      expect(solution.skills.length, solution.key).toBeLessThanOrEqual(20);
      const slugs = solution.skills.map((skill) => skill.slug);
      expect(new Set(slugs).size, `${solution.key} names a skill twice`).toBe(slugs.length);
    }
  });
});

/** The writing rules were 10 lines in code. They are a skill, and the prompt of every run prints its body. */
describe("writing-for-a-reader", () => {
  const skill = () => shippedSkills().find((candidate) => candidate.slug === "writing-for-a-reader")!;
  const body = () => skill().files[0]!.body;

  it("is built in, and always prints", () => {
    expect(skill().frontmatter).toMatchObject({ builtIn: true, always: true });
    expect(skill().frontmatter.description.startsWith("Open this when")).toBe(true);
  });

  it("holds the rules for a sentence and for what the agent says", () => {
    for (const phrase of ["the way you talk to a colleague", "conversational language", "active voice", "the number, the date and the name", "a metaphor, an idiom or a slogan", "Do not use em dashes.", "a feeling that you do not have", "apologise"]) expect(body(), phrase).toContain(phrase);
  });

  it("holds the words to leave out and the patterns to cut", () => {
    for (const phrase of ["delve", "leverage", "it's worth noting", "not X, but Y", "Repeat the first word.", "\"names\" as a verb"]) expect(body(), phrase).toContain(phrase);
  });

  it("teaches no sentence length and no Simplified Technical English, and it has no em dash", () => {
    for (const phrase of ["Simplified Technical English", "ASD-STE100", "under 20 words"]) expect(body(), phrase).not.toContain(phrase);
    expect(body()).not.toContain("\u2014");
  });

  it("does not leave out a word that the product uses", () => {
    expect(body()).not.toMatch(/\bharness\b/);
  });
});

describe("reading a skill directory", () => {
  it("refuses a directory whose name is not the frontmatter's name", () => {
    const root = mkdtempSync(join(tmpdir(), "flywheel-skill-"));
    mkdirSync(join(root, "one-thing"));
    writeFileSync(join(root, "one-thing", "SKILL.md"), "---\nname: another-thing\ndescription: Mismatch.\n---\n\n# x\n");
    expect(() => readSkillDirectory(join(root, "one-thing"))).toThrow(/directory is "one-thing" but the frontmatter name is "another-thing"/);
  });

  it("puts SKILL.md first and the rest in path order, skipping hidden files", () => {
    const root = mkdtempSync(join(tmpdir(), "flywheel-skill-"));
    const dir = join(root, "ordered");
    mkdirSync(join(dir, "references"), { recursive: true });
    writeFileSync(join(dir, "zeta.md"), "z");
    writeFileSync(join(dir, "SKILL.md"), "---\nname: ordered\ndescription: Order.\n---\n\n# x\n");
    writeFileSync(join(dir, "references", "alpha.md"), "a");
    writeFileSync(join(dir, ".hidden"), "no");
    expect(readSkillDirectory(dir).files.map((file) => file.path)).toEqual(["SKILL.md", "references/alpha.md", "zeta.md"]);
  });

  it("skips a directory with no SKILL.md when reading a root", () => {
    const root = mkdtempSync(join(tmpdir(), "flywheel-skills-"));
    mkdirSync(join(root, "real"));
    mkdirSync(join(root, "not-a-skill"));
    writeFileSync(join(root, "real", "SKILL.md"), "---\nname: real\ndescription: Real.\n---\n\n# x\n");
    writeFileSync(join(root, "not-a-skill", "README.md"), "nope");
    expect(readSkillsRoot(root).map((skill) => skill.slug)).toEqual(["real"]);
  });
});
