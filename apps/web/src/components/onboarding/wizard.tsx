"use client";

import { useCallback, useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import type { Company } from "@hindsight-os/shared";
import { useRouter } from "@/i18n/navigation";
import { fetchHarnesses } from "@/lib/api/harnesses";
import { useFinishOnboarding } from "@/lib/api/onboarding";
import { rememberLastCompany } from "@/lib/last-company";
import { clearDraft, readDraft, writeDraft } from "@/lib/onboarding-draft";
import { PageContainer } from "@/components/app-shell";
import { StepConnect, type HarnessSelection } from "./step-connect";
import { StepOrganization } from "./step-organization";
import { StepReview } from "./step-review";
import { Stepper, type Step } from "./stepper";

/**
 * Name it, see what it will run on, finish. The operator answers one question; the CEO's name, charter, goal, project
 * and first task are defaults, and the harness arrives already selected from detection.
 */
export function OnboardingWizard() {
  const t = useTranslations("onboarding");
  const router = useRouter();
  const [step, setStep] = useState<Step>("organization");
  const [company, setCompany] = useState<Company | null>(null);
  const [selection, setSelection] = useState<HarnessSelection | null>(null);
  const finish = useFinishOnboarding(company?.id ?? "");

  // A reload during the walk returns to the connect step for the company already created, never creating a second one.
  useEffect(() => {
    const draft = readDraft();
    if (draft) {
      setCompany(draft.company);
      setStep("connect");
    }
  }, []);

  /**
   * Detection runs the coding agents' own sign-in checks and can take 15 s the first time; the server then caches it
   * for a minute. Asking for it the moment the wizard opens spends that wait while the operator is typing the name,
   * so the second step has its tiles immediately instead of a quarter-minute of skeleton. The answer is discarded:
   * the connect step asks again, scoped to the company, and that call lands on the warm cache.
   */
  useEffect(() => {
    void fetchHarnesses(null).catch(() => {});
  }, []);

  const onCreated = useCallback((created: Company) => {
    setCompany(created);
    writeDraft({ company: created });
    setStep("connect");
  }, []);

  const onFinish = () => {
    if (!company || !selection) return;
    finish.mutate(
      { harness: { kind: selection.kind } },
      {
        onSuccess: (result) => {
          rememberLastCompany(company.slug);
          clearDraft();
          router.push(`/c/${company.slug}/tasks/${result.task.identifier}`);
        },
      },
    );
  };

  return (
    <PageContainer className="max-w-[640px] py-16 xl:max-w-[640px] 2xl:max-w-[640px]">
      <h1 className="sr-only">{t("title")}</h1>
      <Stepper step={step} onJump={setStep} />
      {step === "organization" ? <StepOrganization existing={company} onCreated={onCreated} /> : null}
      {step === "connect" && company ? (
        <StepConnect companyId={company.id} selection={selection} onSelect={setSelection} onBack={() => setStep("organization")} onContinue={() => setStep("review")} />
      ) : null}
      {step === "review" && company && selection ? (
        <StepReview company={company} selection={selection} pending={finish.isPending} onBack={() => setStep("connect")} onFinish={onFinish} />
      ) : null}
    </PageContainer>
  );
}
