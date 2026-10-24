import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * The files onboarding writes into the company: the CEO's charter, the first task's brief, and the greeting the operator
 * reads first; and, for a company run by a Chief of Staff (P10a), the Chief's charter and her fixed greeting. They are
 * markdown next to this file in the workspace and copied next to the bundle by the CLI's esbuild config, where
 * `HOS_ONBOARDING_ASSETS_DIR` points at them.
 */
const dir = () => process.env.HOS_ONBOARDING_ASSETS_DIR ?? fileURLToPath(new URL("./assets", import.meta.url));

// Read at module load so a bundle that forgot the assets fails at boot, with the fix, not at the first onboarding.
const load = (name: string) => {
  const path = join(dir(), name);
  try {
    return readFileSync(path, "utf8");
  } catch {
    throw new Error(`Onboarding asset missing: ${path}. Set HOS_ONBOARDING_ASSETS_DIR to the directory holding ceo-charter.md, first-task.md, greeting.md, chief-charter.md and chief-greeting.md.`);
  }
};
const CEO_CHARTER = load("ceo-charter.md");
const FIRST_TASK = load("first-task.md");
const GREETING = load("greeting.md");
const CHIEF_CHARTER = load("chief-charter.md");
const CHIEF_GREETING = load("chief-greeting.md");

const fill = (text: string, values: Record<string, string>) => text.replace(/\{\{(\w+)\}\}/g, (_, key: string) => values[key] ?? "");

export function renderCeoCharter(input: { ceoName: string; companyName: string; companyDescription: string }): string {
  const described = input.companyDescription.trim();
  const description = described ? `## About the company\n\n${described}\n` : "";
  return `${fill(CEO_CHARTER, { ceoName: input.ceoName, companyName: input.companyName, companyDescription: description })
    .replace(/\n{3,}/g, "\n\n")
    .trimEnd()}\n`;
}

export function renderFirstTaskBrief(input: { companyName: string }): string {
  return fill(FIRST_TASK, { companyName: input.companyName });
}

export function renderGreeting(input: { ceoName: string; companyName: string }): string {
  return fill(GREETING, { ceoName: input.ceoName, companyName: input.companyName }).trim();
}

/** P10a: the Chief of Staff's charter, the system prompt of every run she makes. The company name is the only variable. */
export function renderChiefCharter(input: { companyName: string }): string {
  return `${fill(CHIEF_CHARTER, { companyName: input.companyName }).trimEnd()}\n`;
}

/**
 * The Chief's first words, fixed: three paragraphs the wizard posts as three comments on the conversation task, so the
 * Boss reads them as messages rather than as one block. Split on blank lines; nothing in them is templated.
 */
export function renderChiefGreeting(): string[] {
  return CHIEF_GREETING.trim()
    .split(/\n\s*\n/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean);
}
