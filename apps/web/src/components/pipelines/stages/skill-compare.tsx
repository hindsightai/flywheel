"use client";

import { Equal, Minus, Pencil, Plus } from "lucide-react";
import { useTranslations } from "next-intl";
import type { SkillPartChange } from "@hindsight-os/shared";
import { Badge, Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, Skeleton } from "@hindsight-os/ui";
import { useCompany } from "@/components/company-context";
import { ErrorState } from "@/components/error-state";
import { Markdown } from "@/components/markdown";
import { useSkillVersionCompare } from "@/lib/api/skills";
import { partBody } from "./skill-text";

type Status = SkillPartChange["status"];

const BADGE = { same: "neutral", changed: "info", added: "success", removed: "destructive" } as const;
const ICON = { same: Equal, changed: Pencil, added: Plus, removed: Minus } as const;

/**
 * Version `versionNumber` of a skill against the earlier version `against`, part by part. Each part has its status
 * in words and an icon. A changed part shows both texts, the earlier text first.
 */
export function SkillCompare({ skill, versionNumber, against, onClose }: { skill: { id: string; name: string }; versionNumber: number; against: number; onClose: () => void }) {
  const company = useCompany();
  const t = useTranslations("pipelines.compare");
  const compare = useSkillVersionCompare(company.id, skill.id, versionNumber, against);
  const parts = compare.data?.parts ?? [];
  const count = (status: Status) => parts.filter((part) => part.status === status).length;
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent className="max-w-3xl gap-4">
        <DialogHeader>
          <DialogTitle className="pr-8">{t("title", { against, n: versionNumber, skill: skill.name })}</DialogTitle>
          {compare.data ? <DialogDescription>{t("summary", { changed: count("changed"), added: count("added"), removed: count("removed"), same: count("same") })}</DialogDescription> : null}
        </DialogHeader>
        {compare.isError ? (
          <ErrorState error={compare.error} onRetry={() => void compare.refetch()} />
        ) : compare.isPending ? (
          <div className="flex flex-col gap-2" aria-busy>
            <Skeleton className="h-16" />
            <Skeleton className="h-16" />
          </div>
        ) : parts.length === 0 ? (
          <p className="text-[13px] text-muted-foreground">{t("empty")}</p>
        ) : (
          <ol className="flex flex-col gap-2">
            {parts.map((part, at) => (
              <Part key={at} part={part} versionNumber={versionNumber} against={against} />
            ))}
          </ol>
        )}
      </DialogContent>
    </Dialog>
  );
}

function Part({ part, versionNumber, against }: { part: SkillPartChange; versionNumber: number; against: number }) {
  const t = useTranslations("pipelines.compare");
  const Icon = ICON[part.status];
  return (
    <li className="flex flex-col gap-2.5 rounded-[10px] border border-border px-3.5 py-3" data-status={part.status}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="min-w-0 break-words text-[13px] font-semibold leading-[19px] text-foreground">{part.heading ?? t("noHeading")}</h3>
        <Badge variant={BADGE[part.status]}>
          <Icon className="size-3" aria-hidden />
          {t(`status.${part.status}`)}
        </Badge>
      </div>
      {part.status === "same" ? null : (
        <div className={part.status === "changed" ? "grid grid-cols-1 gap-2.5 sm:grid-cols-2" : "grid grid-cols-1"}>
          {part.before !== null ? <PartText label={t("version", { n: against })} text={partBody(part.before, part.heading)} /> : null}
          {part.after !== null ? <PartText label={t("version", { n: versionNumber })} text={partBody(part.after, part.heading)} /> : null}
        </div>
      )}
    </li>
  );
}

function PartText({ label, text }: { label: string; text: string }) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5 rounded-[8px] border border-border bg-background px-3 py-2.5">
      <span className="text-[11px] font-semibold uppercase leading-4 tracking-wider text-muted-foreground">{label}</span>
      <Markdown topHeading={4} className="gap-2 text-[12.5px] [&>*:first-child]:mt-0">
        {text}
      </Markdown>
    </div>
  );
}
