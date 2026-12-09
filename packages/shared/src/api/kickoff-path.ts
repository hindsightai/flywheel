import { z } from "zod";
import { Slug } from "../domain/slug";

/** The kinds of step on the getting-started path. An entry has at most one of each kind but `step`, in this order. */
export const GETTING_STARTED_KINDS = ["step", "discovery", "plan", "pilot"] as const;

/**
 * One step from install to the team's first approved work. The server opens the step's task for the lead when every
 * step in `after` is done. The step is done when the lead has what `enough` says.
 */
export const SolutionGettingStartedStep = z
  .object({
    key: Slug,
    /** What the step gets done, in a sentence. */
    goal: z.string().min(1).max(300),
    /** What the lead must have before the step is done. */
    enough: z.string().min(1).max(500),
    /** A skill the entry lists for the lead's role. The lead's task for the step carries it. */
    skill: Slug.optional(),
    /** When the boss must see the result before the step is done: what the boss sees, and what the boss is asked. */
    checkpoint: z
      .object({
        shows: z.array(z.enum(["text", "audio", "image", "video", "document"])).min(1),
        asks: z.string().min(1).max(300),
      })
      .optional(),
    /** The keys of the earlier steps that must be done first. */
    after: z.array(Slug).max(10).default([]),
    kind: z.enum(GETTING_STARTED_KINDS).default("step"),
  })
  .meta({ id: "SolutionGettingStartedStep" });
export type SolutionGettingStartedStep = z.infer<typeof SolutionGettingStartedStep>;

export const KickoffPath = z
  .array(SolutionGettingStartedStep)
  .max(12)
  .superRefine((steps, ctx) => {
    const at = (path: (string | number)[], message: string) => ctx.addIssue({ code: "custom", path, message });
    const earlierKeys = new Set<string>();
    let lastKindRank = -1;
    const seenKinds = new Set<string>();
    steps.forEach((step, index) => {
      if (earlierKeys.has(step.key)) at([index, "key"], `Name each getting-started step once: ${step.key}`);
      if (new Set(step.after).size !== step.after.length) at([index, "after"], "Name each earlier step once");
      for (const key of step.after) if (!earlierKeys.has(key)) at([index, "after"], `No earlier step called ${key}`);
      if (step.checkpoint && new Set(step.checkpoint.shows).size !== step.checkpoint.shows.length)
        at([index, "checkpoint", "shows"], "Name each kind of media once");
      if (step.kind !== "step") {
        const rank = GETTING_STARTED_KINDS.indexOf(step.kind);
        if (seenKinds.has(step.kind)) at([index, "kind"], `A path has one ${step.kind} step at most`);
        else if (rank < lastKindRank) at([index, "kind"], "The discovery step comes before the plan step, and the plan step before the pilot step");
        seenKinds.add(step.kind);
        lastKindRank = Math.max(lastKindRank, rank);
      }
      earlierKeys.add(step.key);
    });
    // The plan is one of the steps. A path without it would never give the lead the plan task.
    if (steps.length > 0 && !steps.some((step) => step.kind === "plan")) at([], "A getting-started path has a plan step");
  });
