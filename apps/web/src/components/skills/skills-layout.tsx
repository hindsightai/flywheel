"use client";

import { BookOpen, Compass, GitBranch } from "lucide-react";
import { useTranslations } from "next-intl";
import { SubNav } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { useCompany } from "@/components/company-context";

export type SkillsSection = "installed" | "discover" | "sources";

/** P9 W6: the skills area's left nav — Installed, Discover, Sources — over whatever the section shows. */
export function SkillsLayout({ section, children }: { section: SkillsSection; children: React.ReactNode }) {
  const company = useCompany();
  const t = useTranslations("skills");
  const base = `/c/${company.slug}/skills`;
  const groups = [
    {
      key: "skills",
      items: [
        { key: "installed", href: base, label: t("installed"), icon: <BookOpen />, active: section === "installed" },
        { key: "discover", href: `${base}/discover`, label: t("discover"), icon: <Compass />, active: section === "discover" },
        { key: "sources", href: `${base}/sources`, label: t("sources"), icon: <GitBranch />, active: section === "sources" },
      ],
    },
  ];
  return (
    <div className="flex flex-col gap-6 md:flex-row md:items-start">
      <SubNav data-testid="skills-nav" linkComponent={Link} groups={groups} className="w-full md:w-[200px]" aria-label={t("title")} />
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}
