import { Company } from "@hindsight-os/shared";

const KEY = "hos-onboarding";

export interface OnboardingDraft {
  /** The company the first step already created, so a reload never creates a second one. */
  company: Company;
}

/** sessionStorage, not a cookie: the draft belongs to this tab's walk through the wizard and dies with it. */
export function readDraft(): OnboardingDraft | null {
  try {
    const raw = window.sessionStorage.getItem(KEY);
    if (!raw) return null;
    const parsed = Company.safeParse((JSON.parse(raw) as { company?: unknown }).company);
    return parsed.success ? { company: parsed.data } : null;
  } catch {
    return null;
  }
}

export function writeDraft(draft: OnboardingDraft): void {
  try {
    window.sessionStorage.setItem(KEY, JSON.stringify(draft));
  } catch {
    // A private window with storage blocked: the walk still works, a reload just starts over.
  }
}

export function clearDraft(): void {
  try {
    window.sessionStorage.removeItem(KEY);
  } catch {
    // Nothing to do: there is no draft to lose.
  }
}
