"use client";

import { useCallback, useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import type { Company } from "@hindsight-os/shared";
import { ArrowLeft } from "lucide-react";
import { Link, useRouter } from "@/i18n/navigation";
import { useCompanies } from "@/lib/api/companies";
import { useFinishOnboarding } from "@/lib/api/onboarding";
import { readLastCompany, rememberLastCompany } from "@/lib/last-company";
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
  // P9c: the wizard is also how a second company starts, so when one already exists there is a way back to it —
  // the one just left when the cookie says, else the first. On a first run there is nothing to go back to.
  const companies = useCompanies();
  const [lastSlug, setLastSlug] = useState<string | null>(null);
  useEffect(() => setLastSlug(readLastCompany()), []);
  const others = (companies.data ?? []).filter((candidate) => candidate.id !== company?.id);
  const back = others.find((candidate) => candidate.slug === lastSlug) ?? others[0] ?? null;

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
        onSuccess: () => {
          rememberLastCompany(company.slug);
          clearDraft();
          // P10a: the company starts with its Chief of Staff; the landing becomes her conversation when the home page carries it.
          router.push(`/c/${company.slug}/overview`);
        },
      },
    );
  };

  return (
    <PageContainer className="flex max-w-[560px] flex-col py-14 xl:max-w-[560px] 2xl:max-w-[560px]">
      <h1 className="sr-only">{t("title")}</h1>
      {back ? (
        <Link href={`/c/${back.slug}/overview`} className="mb-6 inline-flex items-center gap-1.5 self-start text-[13px] text-muted-foreground hover:text-foreground">
          <ArrowLeft className="size-3.5" aria-hidden />
          {t("back", { company: back.name })}
        </Link>
      ) : null}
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
