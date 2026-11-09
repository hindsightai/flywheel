"use client";

import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Button, SectionLabel } from "@hindsight-os/ui";
import { PageContainer, PageHeader } from "@/components/app-shell";
import { useInstanceInfo } from "@/lib/api/instance";
import { formatDateTime } from "@/lib/format";

/** The one command that installs a new version. The web app cannot run it, because the update stops this service. */
const UPDATE_COMMAND = "hindsight-os update";

/**
 * The version that runs, and how to install a newer one.
 *
 * The CLI checks for a new version once a day. The page shows what that check found: a new version with its notes
 * and the command, the time of the last check, or that the check failed. The person runs the command on the machine.
 */
export function UpdatesPage() {
  const tn = useTranslations("nav");
  const t = useTranslations("updates");
  const info = useInstanceInfo().data;

  return (
    <PageContainer>
      <PageHeader title={tn("updates")} />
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
    </PageContainer>
  );
}

function NewVersion({ current, next, notes }: { current: string; next: string; notes: readonly string[] }) {
  const t = useTranslations("updates");
  const copy = () =>
    navigator.clipboard.writeText(UPDATE_COMMAND).then(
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
            {notes.map((note) => (
              <li key={note}>{note}</li>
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

/** No new version: when the last check answered, or that it failed, or that none has run. */
function CheckState({ check }: { check: { checkedAt: string | null; failedAt: string | null } | null }) {
  const t = useTranslations("updates");
  if (check?.failedAt) return <p className="text-muted-foreground">{t("checkFailed", { time: formatDateTime(check.failedAt) })}</p>;
  if (check?.checkedAt) return <p className="text-muted-foreground">{t("newest", { time: formatDateTime(check.checkedAt) })}</p>;
  return <p className="text-muted-foreground">{t("notChecked")}</p>;
}
