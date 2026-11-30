"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import type { InstanceInfo } from "@hindsight-os/shared";
import { Badge, Button, SectionLabel } from "@hindsight-os/ui";
import { PageContainer, PageHeader } from "@/components/app-shell";
import { useCompany } from "@/components/company-context";
import { useInstanceInfo } from "@/lib/api/instance";
import { useInstallUpdate, useSkills, useUpdateUneditedSkills } from "@/lib/api/skills";
import { formatDateTime } from "@/lib/format";

/** The one command that installs a new version. The web app cannot run it, because the update stops this service. */
const UPDATE_COMMAND = "hindsight-os update";

/**
 * The version that runs, and how to install a newer one.
 *
 * The CLI checks for a new version once a day. The page shows what that check found: a new version with its notes
 * and the command, the time of the last check, or that the check failed. The person runs the command on the machine.
 * Below that are the shipped skills with an update. The new version does not change a skill by itself.
 */
export function UpdatesPage() {
  const tn = useTranslations("nav");
  const t = useTranslations("updates");
  const query = useInstanceInfo();
  const info = query.data;

  return (
    <PageContainer>
      <PageHeader title={tn("updates")} />
      {query.isPending ? (
        <p aria-busy="true" className="text-[13px] text-muted-foreground">
          {t("loading")}
        </p>
      ) : null}
      {query.isError ? (
        <p role="alert" className="text-[13px] text-destructive">
          {t("loadFailed")}
        </p>
      ) : null}
      {info ? (
        <section className="flex max-w-[640px] flex-col gap-4 text-[13px] text-foreground">
          {info.version === "development" ? (
            <p className="text-muted-foreground">{t("development")}</p>
          ) : (
            <>
              <p>{t("running", { version: info.version })}</p>
              {info.update ? <NewVersion current={info.version} next={info.update.available} notes={info.update.notes} /> : <CheckState check={info.releaseCheck} />}
            </>
          )}
        </section>
      ) : null}
      <SkillUpdates />
    </PageContainer>
  );
}

function NewVersion({ current, next, notes }: { current: string; next: string; notes: readonly string[] }) {
  const t = useTranslations("updates");
  // A page on a plain HTTP address has no clipboard, so the copy fails with the same sentence as a refusal.
  const copy = () =>
    (navigator.clipboard?.writeText(UPDATE_COMMAND) ?? Promise.reject(new Error("no clipboard"))).then(
      () => toast.success(t("copied")),
      () => toast.error(t("copyFailed")),
    );
  return (
    <div className="flex flex-col gap-3 rounded-md border border-border bg-card p-4">
      <h2 className="text-[15px] font-semibold leading-[22px]">{t("available", { version: next })}</h2>
      <div className="flex flex-col gap-1.5">
        <SectionLabel as="h3">{t("whatChanges")}</SectionLabel>
        {notes.length > 0 ? (
          <ul className="flex list-disc flex-col gap-1 pl-5">
            {notes.map((note, index) => (
              <li key={index}>{note}</li>
            ))}
          </ul>
        ) : (
          <p className="text-muted-foreground">{t("noNotes")}</p>
        )}
      </div>
      <div className="flex flex-col gap-1.5">
        <p className="text-muted-foreground">{t("commandLabel")}</p>
        <div className="flex items-center gap-2">
          <pre className="min-w-0 flex-1 select-all rounded-md border border-border bg-muted px-3 py-1.5 font-mono text-xs leading-normal text-foreground">{UPDATE_COMMAND}</pre>
          <Button variant="outline" size="sm" onClick={() => void copy()}>
            {t("copy")}
          </Button>
        </div>
        <p className="text-[12px] text-muted-foreground">{t("commandDetail", { current, next })}</p>
      </div>
    </div>
  );
}

/** No new version: when the last check answered, or why it gave none, or that none has run. */
function CheckState({ check }: { check: InstanceInfo["releaseCheck"] }) {
  const t = useTranslations("updates");
  if (check?.failedAt && check.problem === "no-access") return <p className="text-muted-foreground">{t("noAccess")}</p>;
  if (check?.failedAt && check.problem === "no-version") return <p className="text-muted-foreground">{t("noVersion")}</p>;
  if (check?.failedAt) return <p className="text-muted-foreground">{t("checkFailed", { time: formatDateTime(check.failedAt) })}</p>;
  if (check?.checkedAt) return <p className="text-muted-foreground">{t("newest", { time: formatDateTime(check.checkedAt) })}</p>;
  return <p className="text-muted-foreground">{t("notChecked")}</p>;
}

/**
 * The shipped skills with an update. One button updates each skill nobody changed here. A changed skill keeps its
 * own Update button, so the person decides about it alone.
 */
function SkillUpdates() {
  const company = useCompany();
  const t = useTranslations("updates.skills");
  const ts = useTranslations("skills");
  const behind = (useSkills(company.id).data?.items ?? []).filter((skill) => skill.updateAvailable);
  const updateAll = useUpdateUneditedSkills(company.id);
  const updateOne = useInstallUpdate(company.id);
  // What the last "Update all unedited" did. It stays on the page after the list empties.
  const [done, setDone] = useState<string | null>(null);
  const unedited = behind.filter((skill) => !skill.edited).length;
  const run = () =>
    updateAll.mutate(undefined, {
      onSuccess: (result) =>
        setDone(
          [
            t("updatedCount", { count: result.updated.length }),
            ...(result.skipped.length > 0 ? [t("keptCount", { count: result.skipped.length })] : []),
            ...(result.failed.length > 0 ? [t("failedCount", { count: result.failed.length, names: result.failed.map((entry) => entry.skill.slug).join(", ") })] : []),
          ].join(" "),
        ),
    });
  if (behind.length === 0 && done === null) return null;
  return (
    <section aria-labelledby="updates-skills" className="flex max-w-[640px] flex-col gap-3 text-[13px] text-foreground">
      <SectionLabel id="updates-skills">{t("heading")}</SectionLabel>
      {behind.length > 0 ? <p>{behind.length === 1 ? t("summaryOne", { unedited }) : t("summary", { total: behind.length, unedited })}</p> : null}
      <p className="text-[12px] text-muted-foreground">{t("detail")}</p>
      {behind.length > 0 ? (
        <ul className="flex flex-col divide-y divide-border rounded-md border border-border bg-card">
          {behind.map((skill) => (
            <li key={skill.id} className="flex items-center gap-2 px-3 py-2">
              <span className="min-w-0 flex-1 truncate font-mono text-[12px]">{skill.slug}</span>
              {skill.edited ? (
                <>
                  <Badge variant="neutral">{ts("changedHere")}</Badge>
                  <Button variant="outline" size="sm" disabled={updateOne.isPending} onClick={() => updateOne.mutate(skill.id, { onSuccess: () => toast.success(ts("updated")) })}>
                    {ts("update")}
                  </Button>
                </>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      <div className="flex flex-wrap items-center gap-3">
        <Button size="sm" disabled={unedited === 0 || updateAll.isPending} onClick={run}>
          {t("updateAll")}
        </Button>
        <p role="status" className="text-[12px] text-muted-foreground">
          {done}
        </p>
      </div>
    </section>
  );
}
