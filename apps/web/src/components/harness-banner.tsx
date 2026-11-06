"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { AnnouncementBanner, Dialog, DialogContent, DialogHeader, DialogTitle } from "@hindsight-os/ui";
import { RunsOn, type RunsOnChoice } from "@/components/catalog/runs-on";
import { useCompany } from "@/components/company-context";
import { useHarnesses } from "@/lib/api/harnesses";

/** These two are always ready, and neither is how a person expects an agent to think. */
const NOT_A_HARNESS_TO_SIGN_IN_TO = ["process", "http"];

/**
 * No agent can run until one harness is signed in. A person who skipped that step in the terminal learns it here,
 * before an agent fails on it. It stays until a harness is ready, so it has no dismiss button.
 */
export function HarnessBanner() {
  const t = useTranslations("harnessBanner");
  const company = useCompany();
  const harnesses = useHarnesses(company.id);
  const [open, setOpen] = useState(false);
  const [choice, setChoice] = useState<RunsOnChoice | null>(null);

  const items = harnesses.data?.items;
  if (!items || items.some((item) => item.adapter && item.status === "ready" && !NOT_A_HARNESS_TO_SIGN_IN_TO.includes(item.kind))) return null;
  return (
    <>
      <AnnouncementBanner tone="warning" title={t("title")} description={t("description")} cta={{ label: t("action"), onClick: () => setOpen(true) }} />
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("dialogTitle")}</DialogTitle>
          </DialogHeader>
          <RunsOn companyId={company.id} value={choice} onChange={setChoice} />
        </DialogContent>
      </Dialog>
    </>
  );
}
