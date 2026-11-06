"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { AnnouncementBanner, Dialog, DialogContent, DialogHeader, DialogTitle } from "@hindsight-os/ui";
import { RunsOn, type RunsOnChoice } from "@/components/catalog/runs-on";
import { useCompanyBySlug } from "@/lib/api/companies";
import { useHarnesses } from "@/lib/api/harnesses";

/** These two are always ready, and neither is how a person expects an agent to think. */
const NOT_A_HARNESS_TO_SIGN_IN_TO = ["process", "http"];

/**
 * No agent can run until one harness is signed in. A person who skipped that step in the terminal learns it here,
 * before an agent fails on it. It stays until a harness is ready, so it has no dismiss button. The catalog has no company
 * shell, and it is the first screen of a new install, so this takes the slug and reads the organization itself.
 */
export function HarnessBanner({ slug }: { slug: string }) {
  const t = useTranslations("harnessBanner");
  const company = useCompanyBySlug(slug).data;
  const harnesses = useHarnesses(company?.id ?? null);
  const [open, setOpen] = useState(false);
  const [choice, setChoice] = useState<RunsOnChoice | null>(null);

  const items = harnesses.data?.items;
  if (!company || !items || items.some((item) => item.adapter && item.status === "ready" && !NOT_A_HARNESS_TO_SIGN_IN_TO.includes(item.kind))) return null;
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
