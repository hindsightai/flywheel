"use client";

import { useCallback, useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import type { Company } from "@hindsight-os/shared";
import { useRouter } from "@/i18n/navigation";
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

  /*
   * There used to be a prefetch here, on the reasoning that detection was slow enough to be worth starting while the
   * operator typed the company name. Two things were wrong with it. The server has no cache, so the "warm cache" it
   * counted on did not exist; and it asked under a different key than the connect step uses, so the answer could not
   * have been reused even in the browser. It was one extra full detection per wizard — and while detection still sent
   * a turn to the model, that was thousands of tokens of somebody's quota spent on a result nothing read.
   *
   * Detection now asks each CLI whether it is signed in, which takes about a tenth of a second and costs nothing, so
   * there is nothing left worth starting early. The connect step asks once, when it is the step being looked at.
   */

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
