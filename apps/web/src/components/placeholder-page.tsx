"use client";

import { FolderKanban, Inbox, ListChecks, Target, type LucideIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { PageContainer, PageHeader } from "@/components/app-shell";
import { useCompany } from "@/components/company-context";
import { EmptyState } from "@/components/empty-state";

export type PlaceholderSection = "inbox" | "tasks" | "projects" | "goals";

const ICONS: Record<PlaceholderSection, LucideIcon> = { inbox: Inbox, tasks: ListChecks, projects: FolderKanban, goals: Target };

/** Every sidebar item resolves to a page; phase 5 replaces these bodies without touching routes or nav. */
export function PlaceholderPage({ section }: { section: PlaceholderSection }) {
  const company = useCompany();
  const tn = useTranslations("nav");
  const t = useTranslations("placeholder");
  return (
    <PageContainer>
      <PageHeader title={tn(section)} description={t(section)} />
      <EmptyState
        icon={ICONS[section]}
        title={t("title")}
        description={t("hint")}
        action={
          <Button variant="outline" asChild>
            <Link href={`/c/${company.slug}/agents`}>{t("goToAgents")}</Link>
          </Button>
        }
      />
    </PageContainer>
  );
}
