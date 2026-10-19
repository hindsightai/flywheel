import { z } from "zod";
import { Agent } from "./agents";
import { Goal } from "./goals";
import { Project } from "./projects";
import { Task } from "./tasks";

/**
 * Nothing here is required, and nothing here is asked of the operator. They named the company; the rest of onboarding
 * runs on defaults — the CEO is called "CEO" and lands on the harness the instance recommends, exactly as a hire made
 * by hand does. The fields exist so the wizard can pass on what it already connected, not so anyone has to choose.
 */
export const OnboardingRequest = z
  .object({
    /** Omitted: the harness the adapter registry recommends. */
    harness: z
      .object({
        /**
         * Any kind the registry can run. Validated against the registry rather than a closed list here, so a test
         * harness or a later adapter needs no schema change.
         */
        kind: z.string().min(1).max(40),
        model: z.string().min(1).max(120).optional(),
      })
      .optional(),
    /** Omitted or blank: "CEO". */
    ceoName: z.string().trim().max(120).optional(),
  })
  .meta({ id: "OnboardingRequest" });
export type OnboardingRequest = z.infer<typeof OnboardingRequest>;

/** `changed: false` is a repeat: the same company, the same four records, nothing created. */
export const OnboardingResult = z.object({ changed: z.boolean(), ceo: Agent, goal: Goal, project: Project, task: Task }).meta({ id: "OnboardingResult" });
export type OnboardingResult = z.infer<typeof OnboardingResult>;
