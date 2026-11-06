"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { CHARTER_DOCUMENT, type Agent, type DocumentRevisionSummary } from "@hindsight-os/shared";
import { Button, Card, CardContent, CardDescription, CardHeader, CardTitle, Label, Textarea } from "@hindsight-os/ui";
import { usePatchAgent } from "@/lib/api/agents";
import { useDocuments, useRestoreRevision, useRevisions } from "@/lib/api/documents";
import { useApiErrorMessage } from "@/lib/api/errors";
import { formatDateTime } from "@/lib/format";
import { useActorLabel } from "@/components/actor-chip";

/**
 * The charter and its history.
 *
 * The form is keyed on the charter text. A restore or an agent's change replaces the text, so the form starts again
 * from the new text. Retired agents are read-only, because the server rejects edits.
 */
export function CharterEditor({ agent }: { agent: Agent }) {
  const t = useTranslations("agents.page");
  return (
    <Card>
      <CardHeader className="p-[21px] pb-0">
        <CardTitle className="text-[16px] leading-[22px]">{t("charter")}</CardTitle>
        <CardDescription className="text-[13px] leading-[19px]">{t("charterHint")}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3 p-[21px] pt-4">
        <CharterForm key={agent.charter} agent={agent} />
        <CharterHistory agent={agent} />
      </CardContent>
    </Card>
  );
}

function CharterForm({ agent }: { agent: Agent }) {
  const t = useTranslations("agents.page");
  const patch = usePatchAgent(agent.companyId, agent.id);
  const [draft, setDraft] = useState(agent.charter);
  const dirty = draft !== agent.charter;
  const readOnly = agent.status === "retired";
  return (
    <>
      <Label htmlFor="charter" className="sr-only">
        {t("charter")}
      </Label>
      <Textarea id="charter" value={draft} onChange={(e) => setDraft(e.target.value)} placeholder={t("charterEmpty")} rows={14} className="font-mono text-[12px]" disabled={readOnly} />
      <div className="flex items-center justify-between gap-3">
        <span className="text-[12px] text-muted-foreground">{dirty ? t("unsaved") : ""}</span>
        <Button variant="gradient" disabled={!dirty || readOnly || patch.isPending} onClick={() => patch.mutate({ charter: draft }, { onSuccess: () => toast.success(t("saved")) })}>
          {patch.isPending ? t("saving") : t("save")}
        </Button>
      </div>
    </>
  );
}

/** Every revision of the charter, newest first: who wrote it, when, and why. Each earlier one can be restored. */
function CharterHistory({ agent }: { agent: Agent }) {
  const t = useTranslations("agents.page");
  const errorMessage = useApiErrorMessage();
  const documents = useDocuments(agent.companyId, { ownerKind: "agent", ownerId: agent.id });
  const charterId = documents.data?.find((doc) => doc.key === CHARTER_DOCUMENT.key)?.id ?? null;
  return (
    <div data-testid="charter-history" className="border-t border-border pt-2">
      <div className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{t("charterHistory")}</div>
      {documents.error ? (
        <p role="alert" className="py-1 text-[12px] text-danger-text">
          {errorMessage(documents.error)}
        </p>
      ) : null}
      {documents.data && !charterId ? <p className="py-1 text-[12px] text-muted-foreground">{t("charterNoHistory")}</p> : null}
      {charterId ? <CharterRevisions agent={agent} documentId={charterId} /> : null}
    </div>
  );
}

function CharterRevisions({ agent, documentId }: { agent: Agent; documentId: string }) {
  const t = useTranslations("agents.page");
  const errorMessage = useApiErrorMessage();
  const authorLabel = useActorLabel(agent.companyId);
  const revisions = useRevisions(agent.companyId, documentId);
  const restore = useRestoreRevision(agent.companyId, documentId);
  const items: DocumentRevisionSummary[] = [...(revisions.data ?? [])].sort((a, b) => b.revisionNumber - a.revisionNumber);
  const currentNumber = items[0]?.revisionNumber ?? null;
  const readOnly = agent.status === "retired";
  if (revisions.error) {
    return (
      <p role="alert" className="py-1 text-[12px] text-danger-text">
        {errorMessage(revisions.error)}
      </p>
    );
  }
  return (
    <ul>
      {items.map((row) => (
        <li key={row.id} className="flex items-start justify-between gap-3 border-t border-border py-2 first:border-t-0">
          <div className="min-w-0">
            <div className="text-[12.5px] text-foreground">{t("charterRevision", { n: row.revisionNumber })}</div>
            <div className="text-[11.5px] text-muted-foreground">{row.summary ? t("charterReason", { reason: row.summary }) : t("charterNoReason")}</div>
          </div>
          <div className="shrink-0 text-right text-[11.5px] text-muted-foreground">
            <b className="block font-semibold text-foreground">{authorLabel(row.author) ?? t("charterSomeone")}</b>
            {formatDateTime(row.createdAt)}
            {row.revisionNumber !== currentNumber && !readOnly ? (
              <>
                {" · "}
                <button type="button" className="text-primary hover:underline" onClick={() => restore.mutate(row.revisionNumber)} disabled={restore.isPending}>
                  {t("charterRestore")}
                </button>
              </>
            ) : null}
          </div>
        </li>
      ))}
    </ul>
  );
}
