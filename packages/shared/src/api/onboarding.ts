import { z } from "zod";
import { Agent } from "./agents";
import { Id } from "../domain/slug";
import { Goal } from "./goals";
import { Project } from "./projects";
import { AgentApiKeyIssued } from "./runtime";
import { Task } from "./tasks";

/**
 * Nothing here is required, and nothing here is asked of the operator. They named the company; the rest of onboarding
 * runs on defaults — the Chief of Staff is called "Chief" and lands on the harness the instance recommends, exactly as
 * a hire made by hand does. The field exists so the wizard can pass on what it already connected, not so anyone has to
 * choose.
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
  })
  .meta({ id: "OnboardingRequest" });
export type OnboardingRequest = z.infer<typeof OnboardingRequest>;

/**
 * P10a: a company starts with its Chief of Staff and the conversation she is waiting in. The 201 carries her standing
 * API key, shown this once; the idempotent 200 repeats the same ids without it.
 */
export const ChiefOnboardingResult = z.object({
  /** `changed: false` is a repeat: the same company, the same Chief, the same conversation, nothing created. */
  changed: z.boolean(),
  chief: Agent.extend({ apiKey: AgentApiKeyIssued.optional() }),
  conversationTaskId: Id,
});
export type ChiefOnboardingResult = z.infer<typeof ChiefOnboardingResult>;

/**
 * A company onboarded before P10a, with a CEO, a goal, the Onboarding project and ONB-1, repeats with those (plan
 * D8: existing companies are untouched). Kept for one release so an old web build still parses its repeat.
 */
export const LegacyOnboardingResult = z.object({ changed: z.literal(false), ceo: Agent, goal: Goal, project: Project, task: Task });
export type LegacyOnboardingResult = z.infer<typeof LegacyOnboardingResult>;

export const OnboardingResult = z.union([ChiefOnboardingResult, LegacyOnboardingResult]).meta({ id: "OnboardingResult" });
export type OnboardingResult = z.infer<typeof OnboardingResult>;
