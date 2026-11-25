import { mkdtempSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SOLUTIONS } from "@hindsight-os/shared";
import { describe, expect, it } from "vitest";
import { readSkillDirectory, readSkillsRoot, shippedSkills, solutionSkills } from "./catalog";

describe("the shipped skills", () => {
  /** Every one parses, every one teaches a method, and the set is the one the catalog ships. */
  it("are all present, each parsing and named by its directory", () => {
    const names = shippedSkills().map((skill) => skill.slug);
    expect(names).toEqual(["accounts-and-vault", "asking-the-operator", "changing-a-repository", "channel-playbook", "delegation-and-handoffs", "hiring", "hosted-browser", "keeping-hypotheses", "keeping-team-pages", "learning-from-results", "memory-protocol", "metrics-and-ledger", "operating-principles", "planning-the-schedule", "plans-to-tasks", "review-protocol", "reviewing-the-strategy", "suggesting-improvements", "supervising-the-company", "testing-a-strategy", "working-a-deliverable", "writing-a-plan"]);
    for (const skill of shippedSkills()) {
      expect(skill.files[0]?.path).toBe("SKILL.md");
      expect(skill.frontmatter.description.length).toBeGreaterThan(20);
    }
  });

  /** A skill that requires another names one that exists; a dangling requirement is a prompt with a hole in it. */
  it("require only skills that are also shipped", () => {
    const names = new Set(shippedSkills().map((skill) => skill.slug));
    for (const skill of shippedSkills()) for (const required of skill.frontmatter.requires) expect(names.has(required), `${skill.slug} requires ${required}`).toBe(true);
  });

  /** P27: agents posted two near-identical comments in a row. The principles every agent reads say not to. */
  it("tell every agent to post one comment per step", () => {
    const principles = shippedSkills().find((skill) => skill.slug === "operating-principles");
    expect(principles?.files[0]?.body).toContain("Post one comment per step. Do not restate a comment you just posted.");
  });

  /** Recommendation 3: the Producer made 67 children and gave none an order. The delegation skill tells an agent how. */
  it("tell an agent to give the order when it delegates", () => {
    const delegation = shippedSkills().find((skill) => skill.slug === "delegation-and-handoffs");
    expect(delegation?.files[0]?.body).toContain("blockedByTaskIds");
  });

  /**
   * Spec 2026-11-03: a work product moves through its type's stages, and a task is one step of it. The last done
   * moves it. A send-back moves it to an earlier stage with a reason.
   */
  it("teach that a done task moves the work product, and that nobody reassigns a task to hand it on", () => {
    const deliverable = shippedSkills().find((skill) => skill.slug === "working-a-deliverable")!;
    expect(String(deliverable.frontmatter.version)).toBe("20");
    expect(deliverable.files[0]!.body).toContain("A forward move with `move_work_product` writes the task of the stage it enters, in `task`.");
    const body = deliverable.files[0]!.body;
    expect(body).toContain("A task is one step of a work product. A task has a status and no stage.");
    expect(body).toContain("When your task is the last open task of the work product, done moves the work product.");
    expect(body).toContain("Do not reassign your task to hand the work on.");
    expect(body).toContain("A new work product starts in the first stage of its type. That stage opens a task for its owner.");
    expect(body).toContain("Create a work product when the plan or a finding calls for a new deliverable.");
    // A cancel ends the task and leaves the work product open. Run 2026-11-20.
    expect(body).toContain("Then stop the work product with `stop_work_product`.");
    expect(body).toContain("Do not ask the person to cancel your task: a cancel ends the task and leaves the work product open.");
  });

  it("teach that each stage reads the deliverable document first and writes its result there as a new version", () => {
    const body = shippedSkills().find((skill) => skill.slug === "working-a-deliverable")!.files[0]!.body;
    expect(body).toContain("Read the deliverable with `read_deliverable` before you start your step.");
    expect(body).toContain("Write your stage's result with `write_deliverable`. Send the whole text");
    expect(body).toContain("Do not write the result into a task document and copy it later.");
    const review = shippedSkills().find((skill) => skill.slug === "review-protocol")!;
    expect(String(review.frontmatter.version)).toBe("7");
    expect(review.files[0]!.body).toContain("The work is the deliverable document. Read it with `read_deliverable`.");
    expect(review.files[0]!.body).toContain("Do not copy the text into a task document or a comment to review it.");
  });

  /**
   * 2026-11-22, Short 6. MYORGA-801: the Editor wrote a version for a new video and never handed the video over.
   * MYORGA-818: a working clip handed over after the final reached the person for approval.
   */
  it("teach that only the final goes over with deliverable: true, and a working file goes over without it", () => {
    const deliverable = shippedSkills().find((skill) => skill.slug === "working-a-deliverable")!;
    expect(String(deliverable.frontmatter.version)).toBe("20");
    const body = deliverable.files[0]!.body;
    expect(body).toContain("Hand over the file the person must approve with `hand_over`, its path and `deliverable: true`.");
    expect(body).toContain("Hand over every other file without the flag: a draft, a sample, a test or a check.");
    expect(body).not.toContain("set it to the hash of that file");
    const playbook = solutionSkills("run-a-youtube-channel").find((skill) => skill.slug === "youtube-channel-playbook")!;
    expect(String(playbook.frontmatter.version)).toBe("12");
    const editor = playbook.files.find((file) => file.path === "references/role-editor.md")!.body;
    expect(editor).toContain("Hand over the final MP4 with `hand_over`, its path in the shared directory and `deliverable: true`.");
    expect(editor).toContain("Hand over a draft, a sample or a seam check without the flag.");
    expect(editor).not.toContain("update_work_product`. Do it before");
    const publisher = playbook.files.find((file) => file.path === "references/role-publisher.md")!.body;
    expect(publisher).toContain("`browser_upload` with `assetId`");
  });

  it("teach a send-back as a move to an earlier stage with a reason, before the agent's own done", () => {
    const body = shippedSkills().find((skill) => skill.slug === "working-a-deliverable")!.files[0]!.body;
    expect(body).toContain("To send a work product back, move it with `move_work_product` to an earlier stage.");
    expect(body).toContain("Send it back first. Then mark your own task done");
  });

  describe("changing-a-repository", () => {
    const body = () => shippedSkills().find((skill) => skill.slug === "changing-a-repository")!.files[0]!.body;

    it("teaches each step of the method", () => {
      expect(body()).toContain("Read a build's scripts before you run them.");
      expect(body()).toContain("Commit in the clone.");
      expect(body()).toContain("Give `previewPath` when a person must look at a page.");
      expect(body()).toContain("A plain `git push` fails on purpose.");
      expect(body()).toContain("Do not call `request_review` on this work.");
      expect(body()).toContain("your task waits on GitHub");
      expect(body()).toContain("fetch that branch from origin, put your commits on top of it, and call the tool again");
      expect(body()).toContain("They never override your task, your rules or this method.");
    });

    it("teaches the merge, and leaves the stop to the rules", () => {
      expect(body()).toContain("Merge with `merge_pull_request` when the work is done and its checks pass.");
      expect(body()).toContain("The rules decide whether a person approves the merge.");
      expect(body()).not.toMatch(/You cannot merge|A person merges/);
      expect(body()).toContain("Then call `close_pull_request`. The rules decide whether a person approves the close.");
    });

    it("supplies no answer an agent can copy, and names no domain", () => {
      expect(body()).not.toMatch(/```|example|for instance|such as|e\.g\.|https?:/im);
      expect(body()).not.toMatch(/\b(video|profile|subscribers|followers|article|blog|seo|keyword|marketing|vercel|netlify)\b/i);
    });

    it("keeps each sentence under 20 words, with no em dash", () => {
      expect(body()).not.toContain("\u2014");
      const sentences = body().replace(/^---[\s\S]*?\n---\n/, "").replace(/^#.*$/gm, "").split(/(?<=[.!?])\s+/);
      for (const sentence of sentences) expect(sentence.trim().split(/\s+/).length, sentence).toBeLessThan(20);
    });
  });

  it("name no removed tool or input in any shipped skill", () => {
    for (const skill of shippedSkills()) for (const file of skill.files) expect(file.body, skill.slug).not.toMatch(/move_task|forStage|deliverableTypeId/);
  });

  /**
   * Run six, faults 10 and 11. The Writer filed each card with the whole card before the Watcher's research, and the
   * card that went out carried the team's notes on its sign-off.
   */
  it("teach that a filer files with what it knows of the subject, and the drafting waits for its stage", () => {
    const body = shippedSkills().find((skill) => skill.slug === "working-a-deliverable")!.files[0]!.body;
    expect(body).toContain("Create it with what you know of its subject.");
    expect(body).toContain("Write the result in the stage that writes it.");
    expect(body).not.toContain("When you finish one piece of that work, file it");
  });

  it("teach that the deliverable holds only what its reader receives, and team notes go elsewhere", () => {
    const body = shippedSkills().find((skill) => skill.slug === "working-a-deliverable")!.files[0]!.body;
    expect(body).toContain("The work product holds only what the reader receives.");
    expect(body).toMatch(/Notes for the team go in a comment or a document on the task\./);
  });

  it("teach a new version of a subject that went out as a new work product with the same identity value", () => {
    const body = shippedSkills().find((skill) => skill.slug === "working-a-deliverable")!.files[0]!.body;
    expect(body).toContain("When its subject needs a new version, create a new work product with the same identity value.");
  });

  /** Run six, fault 8: a sweep with nothing to sweep asked the person to review its empty report. */
  it("teach that a check with nothing to do closes without a review", () => {
    const skill = shippedSkills().find((candidate) => candidate.slug === "review-protocol")!;
    expect(String(skill.frontmatter.version)).toBe("7");
    expect(skill.files[0]!.body).toContain("A check that found nothing to do needs no review.");
  });

  /** Part E, Task E3b: a lead read a teammate's raw runtime error and asked the person for another setup. */
  it("teach a lead to read a teammate's runtime fault and leave the fix to the server", () => {
    const body = shippedSkills().find((candidate) => candidate.slug === "delegation-and-handoffs")!.files[0]!.body;
    expect(body).toContain("## When the system blocks a teammate");
    expect(body).toContain("Do not ask the person for a different setup.");
    expect(body).toContain("The server brings the fix to the person on one card");
  });

  /** Part 8: a step another agent does on its own inputs is a child task, and the child names those inputs. */
  it("teach a child task per step, with its inputs named, and a step of a work product that names it", () => {
    const skill = shippedSkills().find((candidate) => candidate.slug === "delegation-and-handoffs")!;
    expect(String(skill.frontmatter.version)).toBe("8");
    const body = skill.files[0]!.body;
    expect(body).toContain("Give `workProductId` when you create it.");
    expect(body).toContain("Name each input document by its key and the task that holds it by its identifier.");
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
    const delegation = shippedSkills().find((candidate) => candidate.slug === "delegation-and-handoffs")!.files[0]!.body;
    expect(delegation).toContain("The done moves the work product to the review stage, and its owner gets the review task.");
    expect(delegation).toContain("A check that writes its own result closes with that result.");
    const deliverable = shippedSkills().find((candidate) => candidate.slug === "working-a-deliverable")!.files[0]!.body;
    expect(deliverable).toContain("Do not set `in_review` by hand.");
    for (const body of [delegation, deliverable]) expect(body).not.toMatch(/```|example|for instance|such as|e\.g\./m);
  });

  it("teach the reviewer of a work product to decide with a note, and to send it back before its own done", () => {
    const body = shippedSkills().find((candidate) => candidate.slug === "review-protocol")!.files[0]!.body;
    expect(body).toContain("## Reviewing a work product in your stage");
    expect(body).toContain("To approve it, mark your task done with `update_task` and a `resolution`");
    expect(body).toContain("To send it back, move it with `move_work_product` to the earlier stage that must change it.");
    expect(body).toContain("Send it back before you mark your task done.");
    expect(body).not.toMatch(/```|example|for instance|such as|e\.g\./m);
  });

  /** Plan Part F, Task F1: a review answers each check of the person's rules before it decides. */
  it("teach the reviewer to answer each check with record_review before it decides", () => {
    const body = shippedSkills().find((candidate) => candidate.slug === "review-protocol")!.files[0]!.body;
    expect(body).toContain("Before you decide, answer every check in the Rules section that applies to this stage. Use record_review.");
    expect(body).toContain("A check you cannot answer is a failed check. Say why in its note.");
  });

  /** Run seven, fault N4: the refreshed card stayed in Published while its children did the work. A new version starts again. */
  it("teach that a new version of a deliverable goes through every stage again", () => {
    const body = shippedSkills().find((candidate) => candidate.slug === "working-a-deliverable")!.files[0]!.body;
    expect(body).toContain("It goes through every stage again.");
  });

  /** Run seven, fault N5: the Watcher searched for customer pages, and the person's answer forbids customer claims. */
  it("teach an agent to read the limits before it chooses what to research, and to read the primary source", () => {
    const skill = shippedSkills().find((candidate) => candidate.slug === "operating-principles")!;
    expect(String(skill.frontmatter.version)).toBe("6");
    const body = skill.files[0]!.body;
    expect(body).toContain("## Read the limits before you research");
    expect(body).toContain("Read them before you choose what to research.");
    expect(body).toContain("Read the documentation of the thing itself.");
    const section = body.slice(body.indexOf("## Read the limits before you research"), body.indexOf("## Do not invent decisions"));
    expect(section).not.toMatch(/```|example|for instance|such as|e\.g\.|competitor|customer|video|channel/im);
  });

  /**
   * 2026-11-18: a video team asked the person how a finished cut should be rendered. The person hired the team
   * because they do not know how. The team finds its own way and asks only about money, accounts and taste.
   */
  it("teach an agent never to ask a person how to do the work, and name what a person decides", () => {
    const body = shippedSkills().find((candidate) => candidate.slug === "operating-principles")!.files[0]!.body;
    const section = body.slice(body.indexOf("## Never ask a person how to do the work"), body.indexOf("## Say what you did, in the thread"));
    expect(section).toContain("Never ask the person which tool to use, how to build a thing, or how a step is done.");
    expect(section).toContain("money above the budget, an account only they can open, and a matter of their own taste or their business");
    expect(section).not.toMatch(/video|render|channel|subscriber/i);
  });

  /** Part 9, Task 9.2: the lead writes the plan first. Every entry gives its lead the skill that teaches how. */
  it("teach the lead to pick the repository, say that the rules decide, and name no product", () => {
    const body = shippedSkills().find((candidate) => candidate.slug === "writing-a-plan")!.files[0]!.body;
    expect(body).toContain("Pick the repository with `choose_repository`, among the repositories the organization can reach. The rules decide whether a person approves the pick.");
    expect(body).not.toContain("A person picks the repository.");
    expect(body).not.toMatch(/\b(GitHub|GitLab|Bitbucket)\b/);
  });

  /** Plan Task N1, PRD 4.1, 4.2 and 7: the plan names the north star, how the team moves its measure, and the first goals. */
  describe("writing-a-plan and the north star", () => {
    const body = () => shippedSkills().find((candidate) => candidate.slug === "writing-a-plan")!.files[0]!.body;
    const section = () => body().slice(body().indexOf("## 1. Find the measure"), body().indexOf("## 2."));

    it("names the north star, asks how the team moves its measure, and asks for the first goals with a hypothesis each", () => {
      expect(section()).toContain("### Name the north star");
      expect(section()).toContain("Write the north star in the plan, with its measure and its done value.");
      expect(body()).toContain("Say how the team moves the measure of the north star.");
      expect(body()).toContain("Propose the first goals when the function has a north star.");
      expect(body()).toContain("Each goal tests one hypothesis.");
      for (const tool of ["read_north_star", "propose_north_star_change", "propose_hypothesis", "set_goal", "list_hypotheses", "list_goals", "schedule_work"]) expect(body(), tool).toContain(`\`${tool}\``);
    });

    it("names no domain and supplies no answer in the north star and goal steps", () => {
      const steps = [section(), body().slice(body().indexOf("## 4."), body().indexOf("## 5."))].join("\n");
      expect(steps).not.toMatch(/```|example|for instance|such as|e\.g\.|https?:/im);
      expect(steps).not.toMatch(/\b(video|channel|site|audience|profile|subscribers|followers|article|blog|seo|keyword|marketing|views|post|newsletter|competitor|customer)\b/i);
      expect(body()).not.toMatch(/\b(video|channel|subscribers|followers|seo|newsletter)\b/i);
      expect(steps).not.toContain("\u2014");
      const sentences = steps.replace(/^#.*$/gm, "").split(/(?<=[.!?])\s+/);
      for (const sentence of sentences) expect(sentence.trim().split(/\s+/).length, sentence).toBeLessThan(20);
    });
  });

  it("give writing-a-plan to the lead of every catalog entry, and to nobody else", () => {
    for (const solution of Object.values(SOLUTIONS)) {
      const lead = solution.roles.find((role) => role.lead)?.key;
      const declared = solution.skills.filter((skill) => skill.slug === "writing-a-plan");
      expect(declared.map((skill) => skill.roles), solution.key).toEqual([[lead]]);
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

  /** PRD 4.6 and 7: the lead answers "Plan the schedule", so the lead of every entry gets the skill. */
  it("give planning-the-schedule to the lead of every catalog entry, and to nobody else", () => {
    for (const solution of Object.values(SOLUTIONS)) {
      const lead = solution.roles.find((role) => role.lead)?.key;
      const declared = solution.skills.filter((skill) => skill.slug === "planning-the-schedule");
      expect(declared.map((skill) => skill.roles), solution.key).toEqual([[lead]]);
    }
  });

  /** Team pages PRD section 6: the lead keeps the team's pages, so the lead of every entry gets the skill. */
  it("give keeping-team-pages to the lead of every catalog entry, and to nobody else", () => {
    for (const solution of Object.values(SOLUTIONS)) {
      const lead = solution.roles.find((role) => role.lead)?.key;
      const declared = solution.skills.filter((skill) => skill.slug === "keeping-team-pages");
      expect(declared.map((skill) => skill.roles), solution.key).toEqual([[lead]]);
    }
  });

  /** Plan Task M8, PRD 4.15.5: each skill of the loop reads the pages first, then recalls with the label keys. */
  it("tell the lead to read the pages first, and to recall with the label keys when a page does not answer", () => {
    for (const slug of ["keeping-hypotheses", "planning-the-schedule", "reviewing-the-strategy"]) {
      const body = shippedSkills().find((skill) => skill.slug === slug)!.files[0]!.body;
      const first = body.split(/^## 2\./m)[0]!;
      expect(first, slug).toContain("Read the pages of the team in your prompt first.");
      expect(first, slug).toContain("When a page does not answer your question, search the memory with `recall`.");
      expect(first, slug).toContain("Filter on the label keys: `goal`, `hypothesis`, `measure`, `test`, `effect`, `cause`, `choice` and `pace`.");
      expect(body, slug).toContain("`keeping-team-pages`");
    }
  });

  describe("keeping-team-pages", () => {
    const body = () => shippedSkills().find((skill) => skill.slug === "keeping-team-pages")!.files[0]!.body;

    it("teaches each point of the team pages PRD section 6 with the page tools", () => {
      for (const tool of ["list_team_pages", "read_team_page", "search_team_pages", "keep_team_page", "change_team_page", "retire_team_page", "recall"]) expect(body(), tool).toContain(`\`${tool}\``);
      expect(body()).toContain("Make a page for a question that the team asks again and again, and that results answer over time.");
      expect(body()).toContain("Do not make a page for a fixed rule.");
      expect(body()).toContain("Do not make a page that repeats a page the server keeps.");
      expect(body()).toContain("Write the source query as a question about the events in the team's memory.");
      expect(body()).toContain("Use `all` only when every run needs the page.");
      expect(body()).toContain("Retire a page that has had no new evidence for 4 weeks.");
      expect(body()).toContain("No fixed count of events is required.");
      expect(body()).toContain("The rules decide whether a person approves first.");
      for (const key of ["goal", "hypothesis", "measure", "test", "effect", "cause", "choice", "pace"]) expect(body(), key).toContain(`\`${key}\``);
    });

    it("supplies no answer an agent can copy, and names no domain", () => {
      expect(body()).not.toMatch(/```|example|for instance|such as|e\.g\.|https?:/im);
      expect(body()).not.toMatch(/\b(video|channel|site|audience|profile|subscribers|followers|article|blog|seo|keyword|marketing|views|post|newsletter|competitor|customer)\b/i);
    });

    it("keeps each sentence under 20 words, with no em dash", () => {
      expect(body()).not.toContain("\u2014");
      const sentences = body().replace(/^---[\s\S]*?\n---\n/, "").replace(/^#.*$/gm, "").split(/(?<=[.!?])\s+/);
      for (const sentence of sentences) expect(sentence.trim().split(/\s+/).length, sentence).toBeLessThan(20);
    });
  });

  describe("planning-the-schedule", () => {
    const body = () => shippedSkills().find((skill) => skill.slug === "planning-the-schedule")!.files[0]!.body;

    it("teaches each step of PRD section 7 with the tools of the loop", () => {
      for (const tool of ["list_goals", "schedule_work", "change_scheduled_work", "hold_plan", "list_deliverable_types", "recall"]) expect(body(), tool).toContain(`\`${tool}\``);
      expect(body()).toContain("Break each goal into dated work.");
      expect(body()).toContain("Read the result wait of each kind of work.");
      expect(body()).toContain("Schedule only the work a goal needs before its next result shows.");
      expect(body()).toContain("Keep the schedule inside the commitment of the function.");
      expect(body()).toContain("Give each goal of the task one answer.");
      expect(body()).toContain("When a goal ends or is dropped, move or cancel its work.");
      expect(body()).toContain("The rules decide whether a person approves first.");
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

  describe("keeping-hypotheses", () => {
    const body = () => shippedSkills().find((skill) => skill.slug === "keeping-hypotheses")!.files[0]!.body;

    it("teaches each step of PRD section 7 with the tools of the loop", () => {
      for (const tool of ["list_hypotheses", "propose_hypothesis", "decide_hypothesis", "start_experiment", "recall"]) expect(body(), tool).toContain(`\`${tool}\``);
      expect(body()).toContain("Propose a hypothesis when the team is about to change how it works because of a belief.");
      expect(body()).toContain("Give the direction of the measure: up or down.");
      expect(body()).toContain("A goal tests one hypothesis.");
      expect(body()).toContain("The evidence is enough when the change is larger than the noise of the measure.");
      expect(body()).toContain("The lead decides.");
      expect(body()).toContain("Record a failed hypothesis with the same care as a held one.");
      expect(body()).toContain("The rules decide whether a person approves first.");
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

  /** The skill teaches the method. It holds no plan, no domain and no sample an agent could copy. */
  it("teach writing a plan as a method, step by step, with no sample to copy and no domain", () => {
    const skill = shippedSkills().find((candidate) => candidate.slug === "writing-a-plan")!;
    expect(String(skill.frontmatter.version)).toBe("20");
    const body = skill.files[0]!.body;
    // Part F: steps 2 to 7 are the questions the Boss chose, and the plan has no fixed headings.
    for (const step of ["## 1. Find the measure", "## 2. Who the work is for", "## 3. How the measure grows", "## 4. Why the approach should reach the goal", "## 5. When to change the approach", "## 6. What does not count as progress", "## 7. Agents to hire", "## 8. Propose the rules", "## 9. Ask to accept the plan", "## 10. Open the work"]) expect(body).toContain(step);
    expect(body).toContain("The Plan page and your own runs show the goals, hypotheses, routines and agents from their records. Do not copy them into the plan.");
    expect(body).toContain('Use the heading "Agents to hire" word for word');
    expect(body).not.toMatch(/seven sections|word for word:|What we are trying to achieve|The measures that multiply into it|The process for each measure|"The team"|What we do not know yet|What good looks like|Where the work is delivered|Name the goals in the plan|Name the processes you own/);
    // Part C4: the rules decide whether a person accepts the plan. The skill states no stop.
    expect(body).toContain("The rules decide whether a person accepts the plan.");
    expect(body).not.toMatch(/The person accepts it\.|Ask the person to accept|When the person accepts the plan, you are woken/);
    for (const tool of ["write_plan", "request_plan_approval", "propose_rule", "hire_agent", "create_task", "create_work_product", "list_connections", "suggest_connection", "hand_over", "set_target"]) expect(body).toContain(tool);
    // UX fixes, Task 5: the lead names the function from its work, in one sentence. The skill gives no name.
    expect(body.match(/^.*`name`.*$/gm)).toHaveLength(1);
    expect(body).toContain("Read each number before you write the target.");
    // Step 1 runs in this order: choose the number, read it, then set the target.
    const choose = body.indexOf("When the person named no number, choose the number");
    const read = body.indexOf("Read each number before you write the target.");
    expect(choose).toBeGreaterThan(-1);
    expect(choose).toBeLessThan(read);
    expect(read).toBeLessThan(body.indexOf("When the person gave no target, propose one."));
    expect(body).toContain("When the person gave no target, propose one. Set it with `set_target`: the target, the day, and the reason.");
    expect(body).toContain("Name the target and its day. They are the ones you set with `set_target`.");
    expect(body).toContain("Decide whether the team tests what it tries.");
    expect(body).toContain("When your function comes from a catalog entry, leave `tests` out of `write_plan`.");
    expect(body).toContain("No correct answer exists to look up.");
    expect(body).toContain("independent check");
    expect(body).toContain("what it delivers, which agent owns it, how it works, and how often it runs");
    expect(body).toMatch(/what to find out, from which sources, and which inputs/);
    expect(body).not.toMatch(/```|^\s*\|.*\|\s*$|example|for instance|such as|e\.g\./im);
    expect(body).not.toMatch(/video|channel|subscriber|follower|profile|battlecard|competitor|customer|views/i);
  });

  /** Connector kinds, Task 32: the plan names a home for each work product, from the organization's connections. */
  it("teach the lead to pick a home for each work product from the organization's connections", () => {
    const body = shippedSkills().find((candidate) => candidate.slug === "writing-a-plan")!.files[0]!.body;
    const step = body.slice(body.indexOf("## 2. Who the work is for"), body.indexOf("## 3."));
    expect(step).toContain("Then name a home for each work product.");
    expect(step).toContain("`list_connections`");
    expect(step).toContain("Prefer a tool the organization already connects");
  });

  /**
   * Spec sections 7.1 and 8: make do, and suggest, never ask. A browser walk saw the lead ask the person which
   * system they publish with. With no tool of a kind, the home is "handed over", and the lead suggests the tool.
   */
  it("teach the lead to hand the work over and suggest the tool when no tool of a kind is connected", () => {
    const body = shippedSkills().find((candidate) => candidate.slug === "writing-a-plan")!.files[0]!.body;
    const step = body.slice(body.indexOf("## 2. Who the work is for"), body.indexOf("## 3."));
    expect(step).toContain("do not ask the person which tool they use");
    expect(step).toContain('Name that home "handed over".');
    expect(step).toContain("`hand_over`");
    expect(step).toContain("`suggest_connection`");
    expect(step).toContain("Do not wait for a home to connect.");
    expect(step).not.toContain("request_access");
    expect(step).not.toMatch(/If no tool fits, name a tool and say what connecting it needs/);
  });

  /**
   * UX fixes, Task 2 (friction item 1b): all the work hung under "Write the plan". The first tasks have no parent.
   * A task for the result never ended: WORKPR-6 stayed open for days and looked stuck, because the result is the
   * function's. Work that repeats runs on routines, and the lead changes them as the numbers show.
   */
  it("teach the lead to file first tasks that end, run repeating work on routines, and change the routines", () => {
    const body = shippedSkills().find((candidate) => candidate.slug === "writing-a-plan")!.files[0]!.body;
    expect(body).not.toContain("One task for the result");
    expect(body).toContain("Every task must have an end that an agent can reach.");
    expect(body).toContain("Send `parentTaskId` as null.");
    expect(body).toContain("Do not file work under your plan task");
    expect(body).toMatch(/`moves`/);
    for (const tool of ["list_routines", "create_routine", "update_routine", "delete_routine"]) expect(body).toContain(tool);
    expect(body).toContain("Do not create a second routine for the same work.");
  });

  /**
   * UX fixes, Task 10 (friction item 7): the lead split each result into a chain of research, draft, check, correction
   * and approval. Each task needed what another task wrote, so the agents spent 58% of their calls reading the
   * platform. One task finds the facts and writes the result. One independent check follows. Each task stands alone.
   */
  it("teach few tasks for each result: one task finds the facts and writes the result, then one independent check", () => {
    const plan = shippedSkills().find((candidate) => candidate.slug === "writing-a-plan")!;
    const tasks = shippedSkills().find((candidate) => candidate.slug === "plans-to-tasks")!;
    for (const skill of [plan, tasks]) {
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
  it("teach the lead to learn each subject before it files the subject's task, and to name what to probe", () => {
    const skill = shippedSkills().find((candidate) => candidate.slug === "writing-a-plan")!;
    expect(String(skill.frontmatter.version)).toBe("20");
    const body = skill.files[0]!.body;
    expect(body).toContain("### One task for each subject");
    expect(body).toContain("learn what is particular about it");
    expect(body).toContain("what to probe for this subject");
    expect(body).toContain("Two tasks that differ only in the name of the subject");
    expect(body).toContain("Each task stands alone");
    const tasks = shippedSkills().find((candidate) => candidate.slug === "plans-to-tasks")!;
    expect(String(tasks.frontmatter.version)).toBe("5");
    expect(tasks.files[0]!.body).toContain("what to probe for this subject");
    expect(tasks.files[0]!.body).not.toMatch(/```|example|for instance|such as|e\.g\./im);
  });

  /** Part 6: an agent's hire starts at once unless a rule from the person holds hires. Part 9: the plan decides who the work needs. */
  it("teach that the plan decides the hires, each with a charter for the job, and that a hire starts at once unless a rule holds it", () => {
    const skill = shippedSkills().find((candidate) => candidate.slug === "hiring")!;
    expect(String(skill.frontmatter.version)).toBe("7");
    const body = skill.files[0]!.body;
    // Part F: the plan lists the agents the team does not have yet under one heading.
    expect(body).toContain("Hire the agents the plan lists under Agents to hire.");
    expect(body).not.toContain("The team");
    expect(body).toContain("the hire starts at once");
    expect(body).toContain("a rule from the person holds hires");
    expect(body).toContain("Write the charter for this job");
    expect(body).toContain("While a rule holds the plan, nobody is hired before the plan is accepted.");
    expect(body).not.toContain("Nobody is hired before the person accepts the plan.");
    expect(body).not.toMatch(/work that repeats|single piece of work|Do not write a charter/i);
    expect(body).not.toMatch(/waits for the operator|approval/i);
    expect(body).not.toMatch(/```|example|for instance|such as|e\.g\./im);
  });

  /** Part E, Task E3: an agent asked the person to restore its workspace. The skill says what a person can answer. */
  it("teach that an agent asks the person only about the person's own work", () => {
    const body = shippedSkills().find((candidate) => candidate.slug === "asking-the-operator")!.files[0]!.body;
    expect(body).toContain("Never ask about your workspace, files, shell, sandbox, tokens or connections.");
    expect(body).toContain("Never ask about a browser profile, a lock, a session or the browser limit. The server handles those.");
    expect(body).toContain("When a held tool call waits on the person, its card already asks.");
  });

  /** WORKPR-46: a held call reached the person with no reason. Only the agent knows it, so the agent explains on the task. */
  it("teach that an agent explains a held act on the request's task, as a method with no sample text", () => {
    const asking = shippedSkills().find((candidate) => candidate.slug === "asking-the-operator")!;
    expect(String(asking.frontmatter.version)).toBe("4");
    const body = asking.files[0]!.body;
    expect(body).toContain("## When a rule holds your act");
    expect(body).toContain("post one comment on that task at once");
    expect(body).toContain("Write the comment for a person who is not technical");
    expect(body).toContain("Say what the act changes, and what it does not change.");
    expect(body).not.toMatch(/```|example|for instance|such as|e\.g\./im);
    const hiring = shippedSkills().find((candidate) => candidate.slug === "hiring")!.files[0]!.body;
    expect(hiring).toContain("When a rule holds your act");
  });

  /** Part 4: a number goes in as a reading. A Watcher kept counts in its own document and reported 0 after 3. */
  it("teach that a number lives in a reading, never in a document table", () => {
    const skill = shippedSkills().find((candidate) => candidate.slug === "metrics-and-ledger")!;
    expect(String(skill.frontmatter.version)).toBe("3");
    const body = skill.files[0]!.body;
    expect(body).toContain("record_reading");
    expect(body).toContain("once per deliverable per read time");
    expect(body).toContain("Counted by the server today");
    expect(body).toContain("Never keep a table of numbers in a document.");
    expect(body).not.toMatch(/```|^\s*\|.*\|\s*$|example|for instance|such as|e\.g\./im);
  });

  /**
   * Task 4.6: a team tests two values of one choice and writes the result into the mission. The skill teaches
   * the method. It holds no result an agent could copy, and no statistic the server does not give.
   */
  it("teach testing a strategy as a method, with no sample to copy", () => {
    const skill = shippedSkills().find((candidate) => candidate.slug === "testing-a-strategy")!;
    expect(String(skill.frontmatter.version)).toBe("6");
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
      for (const tool of ["recall", "record_lookback", "record_reading", "write_skill", "update_routine", "write_plan", "start_experiment"]) expect(body(), tool).toContain(`\`${tool}\``);
    });

    it("teaches each step: settle, pick the far pieces, take one apart, judge real or noise, change the smallest thing, test", () => {
      expect(body()).toContain("median");
      expect(body()).toMatch(/settle/);
      expect(body()).toMatch(/noise/);
      expect(body()).toMatch(/smallest/);
      expect(body()).toMatch(/Search the team's memory with `recall` before/);
      expect(body()).toMatch(/Read the result of the test before you change the same thing again/);
    });

    /** Plan Task N1, PRD 4.11 and 7: each change names the hypothesis, the goal or the test that is its reason. */
    it("asks to link each change to a hypothesis, a goal or a test, with the reason inputs", () => {
      expect(body()).toContain("Link each change to the hypothesis, the goal or the test it comes from.");
      for (const input of ["hypothesisId", "goalId", "experimentId"]) expect(body(), input).toContain(`\`${input}\``);
      for (const tool of ["write_skill", "update_routine", "write_plan", "hire_agent"]) expect(body(), tool).toContain(`\`${tool}\``);
      expect(body()).toContain("Decisions from results");
    });

    /** Plan Part F, Task F2: a fault that comes back changes the method that let it through. */
    it("teaches to change the step or the routine that let a fault through again, and to name the line", () => {
      expect(String(skill().frontmatter.version)).toBe("4");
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

  /** Part E3: every team gets the loop, through the general skills each entry gives to every role. */
  it("give learning-from-results to every role of every entry", () => {
    for (const solution of Object.values(SOLUTIONS)) {
      const declared = solution.skills.find((skill) => skill.slug === "learning-from-results");
      expect(declared?.roles.length, solution.key).toBe(solution.roles.length);
    }
  });

  /** Part E5: the memory-protocol skill says how an agent writes to memory and reads it, and where the brief puts it. */
  describe("memory-protocol", () => {
    const skill = () => shippedSkills().find((candidate) => candidate.slug === "memory-protocol")!;
    const body = () => skill().files[0]!.body;

    it("is version 4", () => {
      expect(String(skill().frontmatter.version)).toBe("4");
    });

    it("says the agent records what it learns with record_lookback and searches with recall", () => {
      expect(body()).toContain("`record_lookback`");
      expect(body()).toContain("`recall`");
      expect(body()).not.toContain("You cannot add a line to that record yourself");
    });

    it("says where the memory sections are in the brief", () => {
      expect(body()).toContain('"What the team learned"');
      expect(body()).toContain('"What you and your team already know"');
      expect(body()).toMatch(/after the Plan/);
      expect(body()).toMatch(/after the skills/);
    });
  });

  /** The YouTube entry gives the skill to its lead, who writes the result, and to the Editor, who sets the choice. */
  it("give testing-a-strategy to the YouTube lead and the Editor", () => {
    const declared = SOLUTIONS["run-a-youtube-channel"]!.skills.find((skill) => skill.slug === "testing-a-strategy");
    expect(declared?.roles).toEqual(["producer", "editor"]);
  });

  /** No shipped skill names an outside product or the memory system. */
  it("name no outside product and no memory system", () => {
    for (const skill of shippedSkills()) for (const file of skill.files) expect(file.body.toLowerCase(), `${skill.slug}/${file.path}`).not.toMatch(/paperclip|hindsight/);
  });

  /**
   * `CLAUDE.md`: a general skill names no domain. Every company gets this set, so a trade skill here would
   * reach teams that do none of that work. A skill that teaches a trade lives under its solution instead.
   */
  it("name no domain", () => {
    for (const skill of shippedSkills()) {
      for (const file of skill.files) expect(file.body.toLowerCase(), `${skill.slug}/${file.path}`).not.toMatch(/youtube|subscriber|thumbnail|invoice/);
    }
  });

  /** B2: a plan, a task list and a hire name only tools the agent can reach. */
  it("tell the agent to name only a tool it can reach", () => {
    for (const slug of ["writing-a-plan", "plans-to-tasks", "hiring"]) {
      const body = shippedSkills().find((candidate) => candidate.slug === slug)!.files[0]!.body;
      expect(body, slug).toContain("Name only a tool you can reach.");
      expect(body, slug).toContain("Tools you can reach");
      expect(body, slug).toContain("call `request_access` for it");
      if (slug === "writing-a-plan") expect(body).toContain("follow step 2");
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
  it("are the four the YouTube solution declares, each parsing and named by its directory", () => {
    const skills = solutionSkills("run-a-youtube-channel");
    expect(skills.map((skill) => skill.slug)).toEqual(["motion-design", "script-craft", "visual-review", "youtube-channel-playbook"]);
    for (const skill of skills) {
      expect(skill.files[0]?.path).toBe("SKILL.md");
      expect(skill.frontmatter.description.length).toBeGreaterThan(20);
      // Nothing outside the general catalog may be required: these are installed on their own.
      expect(skill.frontmatter.requires, skill.slug).toEqual([]);
    }
    // The playbook carries the four references the solution catalog names, one for each role, and the start of a channel.
    const playbook = skills.find((skill) => skill.slug === "youtube-channel-playbook")!;
    expect(playbook.files.map((file) => file.path)).toEqual([
      "SKILL.md",
      "references/channel-registry.md",
      "references/packaging.md",
      "references/role-editor.md",
      "references/role-producer.md",
      "references/role-publisher.md",
      "references/role-researcher.md",
      "references/role-reviewer.md",
      "references/stages-of-a-video.md",
      "references/starting-a-channel.md",
      "references/style-rules.md",
    ]);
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
  it("are the seventeen the ten solutions ship, each under its own solution", () => {
    const owned = (key: string) => solutionSkills(key).map((skill) => skill.slug);
    expect(owned("run-a-youtube-channel")).toEqual(["motion-design", "script-craft", "visual-review", "youtube-channel-playbook"]);
    expect(owned("automate-seo-strategy")).toEqual(["competitor-pages", "content-strategy", "page-checks", "search-demand-research", "writing-a-page"]);
    expect(owned("turn-visitors-into-customers")).toEqual(["running-an-experiment"]);
    expect(owned("watch-competitors")).toEqual(["battlecard-craft"]);
    expect(owned("look-for-investment-opportunities")).toEqual(["diligence-notes"]);
    expect(owned("publish-long-form-content")).toEqual(["writing-an-article"]);
    expect(owned("write-and-send-the-newsletter")).toEqual(["writing-an-issue"]);
    expect(owned("distribute-content-on-social")).toEqual(["writing-a-channel-version"]);
    expect(owned("run-social-media")).toEqual(["writing-a-post"]);
    expect(owned("get-recommended-in-ai-tools")).toEqual(["writing-a-source-page"]);
    const general = new Set(shippedSkills().map((skill) => skill.slug));
    const keys = ["automate-seo-strategy", "turn-visitors-into-customers", "watch-competitors", "look-for-investment-opportunities", "publish-long-form-content", "write-and-send-the-newsletter", "distribute-content-on-social", "run-social-media", "get-recommended-in-ai-tools"];
    for (const key of keys) {
      for (const skill of solutionSkills(key)) {
        expect(general.has(skill.slug), skill.slug).toBe(false);
        expect(skill.frontmatter.requires, skill.slug).toEqual([]);
        expect(skill.frontmatter.description.length, skill.slug).toBeGreaterThan(20);
      }
    }
  });
});

/** Memory that learns, L1: on 2026-11-19 to 11-21 the person gave rules that some catalog lines contradicted. A new organization must not get those lines. */
describe("the catalog lines the person's rules replaced", () => {
  const everyFile = () => readdirSync(new URL("../solutions", import.meta.url)).flatMap((key) => solutionSkills(key).flatMap((skill) => skill.files.map((file) => ({ where: `${key}/${skill.slug}/${file.path}`, body: file.body }))));

  it("never tell a writer to say where a competitor or another option is stronger", () => {
    for (const file of everyFile()) expect(file.body, file.where).not.toMatch(/where (a|the|another) (competitor|other option|option) is stronger/);
  });

  it("set no fixed cap on the narration pace, and let the story set the length", () => {
    const script = solutionSkills("run-a-youtube-channel").find((skill) => skill.slug === "script-craft")!;
    expect(String(script.frontmatter.version)).toBe("5");
    const body = script.files[0]!.body;
    expect(body).not.toContain("2.6 is the cap");
    expect(body).not.toContain("Count the words from the planned length");
    expect(body).toContain("The story sets the length.");
    expect(body).toContain("Never swap plain words for jargon to fit a length.");
  });

  it("tell a comparison to put our product first and to compare a figure only on the same metric", () => {
    const competitorPages = solutionSkills("automate-seo-strategy").find((skill) => skill.slug === "competitor-pages")!.files[0]!.body;
    expect(competitorPages).toContain("Never make a competitor look better than our product.");
    expect(competitorPages).not.toContain("Say plainly where our product is weak.");
    const pageChecks = solutionSkills("automate-seo-strategy").find((skill) => skill.slug === "page-checks")!.files[0]!.body;
    expect(pageChecks).toContain("Never show a competitor ahead of our product.");
  });
});

/** Teams that test: research splits the brand from the rest and reads the competitors' pages. It gives no sample output. */
describe("search-demand-research", () => {
  const skill = () => solutionSkills("automate-seo-strategy").find((entry) => entry.slug === "search-demand-research")!;

  it("is version 3 and has a section for the brand split, one for the competitors' pages and one for the brief", () => {
    expect(skill().frontmatter.version).toBe("3");
    const body = skill().files[0]!.body;
    expect(body).toContain("## Split the brand from the rest");
    expect(body).toContain("## Read what the competitors win");
    expect(body).toContain("## Brief one article");
  });

  /** The SEO run wrote pages with no brief. The brief reads the top 10 results first and goes in the deliverable. */
  it("briefs an article from the top 10 results into its deliverable document", () => {
    const body = skill().files[0]!.body;
    const brief = body.slice(body.indexOf("## Brief one article"));
    expect(brief).toContain("top 10 results");
    expect(brief).toContain("deliverable document");
  });

  it("gives no sample output", () => {
    expect(skill().files[0]!.body).not.toMatch(/```|^\s*\|.*\|\s*$|for instance|e\.g\./im);
  });
});

/**
 * The SEO run on the VM rewrote two posts that already got search traffic, chose them before its research came
 * back, and had no strategy. The strategy skill starts from the competitors, scores each page and leaves a page
 * that wins.
 */
describe("content-strategy", () => {
  const skill = () => solutionSkills("automate-seo-strategy").find((entry) => entry.slug === "content-strategy")!;

  it("is version 2 and has a section for each step of the method", () => {
    expect(skill().frontmatter.version).toBe("2");
    const body = skill().files[0]!.body;
    for (const heading of ["Do the research first", "Searchable and shareable", "Choose the pillars", "Map each topic to a buyer stage", "Name the content type", "Score each topic", "Write the strategy", "Leave the pages that win", "Change a page that loses", "Keep the strategy current"]) {
      expect(body, heading).toContain(`## ${heading}`);
    }
  });

  it("leaves a page that gets non-brand clicks as it is", () => {
    expect(skill().files[0]!.body).toContain("A page that gets non-brand clicks stays as it is.");
  });

  it("scores each topic on the four weighted factors", () => {
    const body = skill().files[0]!.body;
    for (const weight of ["Customer impact, 40%", "Content-market fit, 30%", "Search potential, 20%", "Resource requirements, 10%"]) {
      expect(body, weight).toContain(weight);
    }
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
describe("competitor-pages", () => {
  const skill = () => solutionSkills("automate-seo-strategy").find((entry) => entry.slug === "competitor-pages")!;

  it("is version 2 and has a section for each format and for the facts about a competitor", () => {
    expect(skill().frontmatter.version).toBe("2");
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
describe("page-checks", () => {
  const skill = () => solutionSkills("automate-seo-strategy").find((entry) => entry.slug === "page-checks")!;

  it("is version 2 and has a section for each rule", () => {
    expect(skill().frontmatter.version).toBe("2");
    const body = skill().files[0]!.body;
    for (const heading of ["Where the search term goes", "The title and the description", "Links inside the site", "Links out", "Pages that compare", "Check before you pass"]) {
      expect(body, heading).toContain(`## ${heading}`);
    }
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
 * with its proof, no hedges, a product call to action in the first 500 words, and the seomachine length and link counts.
 */
describe("writing-a-page", () => {
  const skill = () => solutionSkills("automate-seo-strategy").find((entry) => entry.slug === "writing-a-page")!;

  it("is version 3 and has a section for each step of the method", () => {
    expect(skill().frontmatter.version).toBe("3");
    const body = skill().files[0]!.body;
    for (const heading of ["Read before you write", "The voice", "The opening", "The sections", "Short stories", "Calls to action", "Sources", "Questions and the close", "Write one section at a time", "Score the page before review"]) {
      expect(body, heading).toContain(`## ${heading}`);
    }
  });

  it("bans the generic openings and asks for a hook, the three moves, stories and calls to action", () => {
    const body = skill().files[0]!.body;
    for (const rule of ["Never open with the product or category name followed by \"is\"", "Agree.", "Promise.", "Preview.", "two or three short stories", "Put the first one within the\nfirst 500 words"]) {
      expect(body, rule).toContain(rule);
    }
  });

  it("asks for the first person, the core message with its proof, no hedges and no story labels", () => {
    const body = skill().files[0]!.body;
    for (const rule of ["Use \"I\" for what that person did", "Argue the core message of the style guide", "Do not hedge.", "Do not add a line that says the story is an illustration", "A link to another", "2,000 words or more", "1 to 2 percent", "three to five pages of the site", "Do not repeat an answer that a section already gives"]) {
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
 * share one team, and a team holds one skill per slug. So the long-form entry ships the writing-a-page method under its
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
describe("writing-an-issue", () => {
  const skill = craftSkill("write-and-send-the-newsletter", "writing-an-issue");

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
describe("writing-a-channel-version", () => {
  const skill = craftSkill("distribute-content-on-social", "writing-a-channel-version");

  it("is version 1 and has a section for each step of the method", () => {
    expect(skill().frontmatter.version).toBe("1");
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
describe("writing-a-post", () => {
  const skill = craftSkill("run-social-media", "writing-a-post");

  it("is version 1 and has a section for each step of the method", () => {
    expect(skill().frontmatter.version).toBe("1");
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
describe("writing-a-source-page", () => {
  const skill = craftSkill("get-recommended-in-ai-tools", "writing-a-source-page");

  it("is version 2 and has a section for each step of the method", () => {
    expect(skill().frontmatter.version).toBe("2");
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
 * Run three: the Hindsight OS cards summed up a pricing page. A good card opens with the buyer's decision and says
 * where we lose. The skill names the parts and their order. It holds no card an agent could copy.
 */
describe("battlecard-craft", () => {
  const body = () => solutionSkills("watch-competitors").find((skill) => skill.slug === "battlecard-craft")!.files[0]!.body;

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

  it("is version 4", () => {
    expect(String(solutionSkills("watch-competitors").find((skill) => skill.slug === "battlecard-craft")!.frontmatter.version)).toBe("4");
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

  /**
   * Task 4.6 gave the YouTube entry its thirteenth skill, testing-a-strategy. Part E3 gave every entry
   * learning-from-results. The SEO entry got writing-a-page. Every lead got keeping-hypotheses and
   * planning-the-schedule and reviewing-the-strategy, so an entry declares eighteen at most. The schema allows forty.
   */
  // Plan Task M8 gives keeping-team-pages to every lead, so the largest entry declares nineteen.
  it("goes to at least one role, and the twelve each declare between four and nineteen", () => {
    for (const solution of Object.values(SOLUTIONS)) {
      expect(solution.skills.length, solution.key).toBeGreaterThanOrEqual(4);
      expect(solution.skills.length, solution.key).toBeLessThanOrEqual(19);
      const slugs = solution.skills.map((skill) => skill.slug);
      expect(new Set(slugs).size, `${solution.key} names a skill twice`).toBe(slugs.length);
      // Every role holds the operating principles. It is what the rest of the skills assume.
      const everybody = solution.skills.find((skill) => skill.slug === "operating-principles");
      expect(everybody?.roles.length, solution.key).toBe(solution.roles.length);
    }
  });
});

describe("reading a skill directory", () => {
  it("refuses a directory whose name is not the frontmatter's name", () => {
    const root = mkdtempSync(join(tmpdir(), "hos-skill-"));
    mkdirSync(join(root, "one-thing"));
    writeFileSync(join(root, "one-thing", "SKILL.md"), "---\nname: another-thing\ndescription: Mismatch.\n---\n\n# x\n");
    expect(() => readSkillDirectory(join(root, "one-thing"))).toThrow(/directory is "one-thing" but the frontmatter name is "another-thing"/);
  });

  it("puts SKILL.md first and the rest in path order, skipping hidden files", () => {
    const root = mkdtempSync(join(tmpdir(), "hos-skill-"));
    const dir = join(root, "ordered");
    mkdirSync(join(dir, "references"), { recursive: true });
    writeFileSync(join(dir, "zeta.md"), "z");
    writeFileSync(join(dir, "SKILL.md"), "---\nname: ordered\ndescription: Order.\n---\n\n# x\n");
    writeFileSync(join(dir, "references", "alpha.md"), "a");
    writeFileSync(join(dir, ".hidden"), "no");
    expect(readSkillDirectory(dir).files.map((file) => file.path)).toEqual(["SKILL.md", "references/alpha.md", "zeta.md"]);
  });

  it("skips a directory with no SKILL.md when reading a root", () => {
    const root = mkdtempSync(join(tmpdir(), "hos-skills-"));
    mkdirSync(join(root, "real"));
    mkdirSync(join(root, "not-a-skill"));
    writeFileSync(join(root, "real", "SKILL.md"), "---\nname: real\ndescription: Real.\n---\n\n# x\n");
    writeFileSync(join(root, "not-a-skill", "README.md"), "nope");
    expect(readSkillsRoot(root).map((skill) => skill.slug)).toEqual(["real"]);
  });
});
