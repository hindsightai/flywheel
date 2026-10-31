"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { MISSION_DOCUMENT, type Actor, type BusinessFunction, type DocumentRevisionSummary } from "@hindsight-os/shared";
import { Button, Label, SectionLabel, Textarea } from "@hindsight-os/ui";
import { useApiErrorMessage } from "@/lib/api/errors";
import { useDocument, useDocuments, useRestoreRevision, useReviseDocument, useRevisions } from "@/lib/api/documents";
import { useMe } from "@/lib/api/me";
import { formatDateTime } from "@/lib/format";
import { useAgentLabel } from "@/components/actor-chip";
import { useCompany } from "@/components/company-context";
import { Markdown } from "@/components/markdown";

/** History shows this many revisions until the person asks for all of them. */
const HISTORY_SHOWN = 5;

/** One part of the mission: the text under one `##` heading, or the text before the first one. */
interface MissionSection {
  heading: string | null;
  text: string;
}

/**
 * The mission body, cut at its `##` headings.
 *
 * The `# Mission` title line is dropped, because the block already has that heading. A body with no `##`
 * heading is one section with no heading.
 */
export function missionSections(body: string): MissionSection[] {
  const sections: MissionSection[] = [{ heading: null, text: "" }];
  for (const line of body.split("\n")) {
    const heading = /^##\s+(.+?)\s*$/.exec(line);
    if (heading) sections.push({ heading: heading[1]!, text: "" });
    else if (/^#\s/.test(line) && sections.length === 1 && sections[0]!.text.trim() === "") continue;
    else sections[sections.length - 1]!.text += `${line}\n`;
  }
  return sections.filter((section) => section.heading !== null || section.text.trim() !== "").map((section) => ({ ...section, text: section.text.trim() }));
}

/** Who wrote a revision: the agent's name, "You" for the person who reads the page. */
function useAuthorLabel(companyId: string) {
  const t = useTranslations("mission");
  const agentLabel = useAgentLabel(companyId);
  const me = useMe();
  return (author: Actor | null): string => {
    if (!author) return t("someone");
    if (author.kind === "agent") return agentLabel({ id: author.id }) ?? t("anAgent");
    if (author.kind === "system") return t("system");
    return me.data?.user.id === author.id ? t("you") : t("someone");
  };
}

/**
 * A team's mission, as UX spec section 5.9 block 2 and the mock (`steady-state.html`, Mission) draw it.
 *
 * One mission per business function. It is the function document with key `mission`. The team lead rewrites
 * it and gives the reason. The person can change it, and can restore any earlier revision.
 */
export function TeamMission({ functions }: { functions: readonly BusinessFunction[] }) {
  const t = useTranslations("mission");
  const withMission = functions.filter((fn): fn is BusinessFunction & { pipelineId: string } => fn.pipelineId !== null);
  if (withMission.length === 0) return null;
  return (
    <section id="mission" className="flex scroll-mt-4 flex-col gap-3" data-testid="team-mission">
      <SectionLabel action={<span className="text-muted-foreground">{t("note")}</span>}>{t("title")}</SectionLabel>
      {withMission.map((fn) => (
        <div key={fn.id} className="flex flex-col gap-2">
          {withMission.length > 1 ? <h3 className="text-[13px] font-semibold text-foreground">{fn.name}</h3> : null}
          <FunctionMission pipelineId={fn.pipelineId} />
        </div>
      ))}
    </section>
  );
}

/** The mission of one function: the current text, who wrote it, and its history. */
function FunctionMission({ pipelineId }: { pipelineId: string }) {
  const company = useCompany();
  const t = useTranslations("mission");
  const errorMessage = useApiErrorMessage();
  const documents = useDocuments(company.id, { ownerKind: "pipeline", ownerId: pipelineId });
  const missionId = documents.data?.find((doc) => doc.key === MISSION_DOCUMENT.key)?.id ?? null;
  const mission = useDocument(company.id, missionId);
  const failed = documents.error ?? mission.error;

  return (
    <div className="rounded-lg border border-border bg-card p-4">
      {documents.isPending || (missionId && mission.isPending) ? <p className="text-[13px] text-muted-foreground">{t("loading")}</p> : null}
      {failed ? (
        <p role="alert" className="text-[13px] text-danger">
          {errorMessage(failed)}
        </p>
      ) : null}
      {documents.data && !missionId ? <p className="text-[13px] text-muted-foreground">{t("none")}</p> : null}
      {missionId && mission.data ? <MissionBody documentId={missionId} body={mission.data.currentRevision.body} current={mission.data.currentRevision} /> : null}
    </div>
  );
}

function MissionBody({ documentId, body, current }: { documentId: string; body: string; current: { revisionNumber: number; author: Actor | null; createdAt: string } }) {
  const company = useCompany();
  const t = useTranslations("mission");
  const authorLabel = useAuthorLabel(company.id);
  const [changing, setChanging] = useState(false);
  const sections = missionSections(body);

  return (
    <div className="flex flex-col gap-3">
      {changing ? (
        <ChangeMissionForm documentId={documentId} body={body} onDone={() => setChanging(false)} />
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-2">
            {sections.map((section, index) => (
              <div key={`${index}-${section.heading ?? ""}`} data-testid="mission-section" className={section.heading === null ? "sm:col-span-2" : undefined}>
                {section.heading !== null ? <div className="mb-1 text-[10.5px] font-semibold uppercase tracking-wide text-muted-foreground">{section.heading}</div> : null}
                {section.text ? <Markdown>{section.text}</Markdown> : null}
              </div>
            ))}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p data-testid="mission-current" className="text-[11.5px] text-muted-foreground">
              {t("current", { n: current.revisionNumber, author: authorLabel(current.author), time: formatDateTime(current.createdAt) })}
            </p>
            <button type="button" className="text-[12px] text-primary hover:underline" onClick={() => setChanging(true)}>
              {t("change")}
            </button>
          </div>
        </>
      )}
      <MissionHistory documentId={documentId} currentNumber={current.revisionNumber} />
    </div>
  );
}

/** Every revision, newest first: who wrote it, when, and why. Each earlier one can be restored. */
function MissionHistory({ documentId, currentNumber }: { documentId: string; currentNumber: number }) {
  const company = useCompany();
  const t = useTranslations("mission");
  const authorLabel = useAuthorLabel(company.id);
  const errorMessage = useApiErrorMessage();
  const revisions = useRevisions(company.id, documentId);
  const restore = useRestoreRevision(company.id, documentId);
  const [all, setAll] = useState(false);
  const items: DocumentRevisionSummary[] = revisions.data ?? [];
  const shown = all ? items : items.slice(0, HISTORY_SHOWN);

  return (
    <div data-testid="mission-history" className="border-t border-border pt-2">
      <div className="text-[10.5px] font-semibold uppercase tracking-wide text-muted-foreground">{t("history")}</div>
      {revisions.isPending ? <p className="py-1 text-[12px] text-muted-foreground">{t("loading")}</p> : null}
      {revisions.error ? (
        <p role="alert" className="py-1 text-[12px] text-danger">
          {errorMessage(revisions.error)}
        </p>
      ) : null}
      <ul>
        {shown.map((row) => (
          <li key={row.id} className="flex items-start justify-between gap-3 border-t border-border py-2 first:border-t-0">
            <div className="min-w-0">
              <div className="text-[12.5px] text-foreground">{t("revision", { n: row.revisionNumber })}</div>
              <div className="text-[11.5px] text-muted-foreground">{row.summary ? t("reason", { reason: row.summary }) : t("noReason")}</div>
            </div>
            <div className="shrink-0 text-right text-[11.5px] text-muted-foreground">
              <b className="block font-semibold text-foreground">{authorLabel(row.author)}</b>
              {formatDateTime(row.createdAt)}
              {row.revisionNumber !== currentNumber ? (
                <>
                  {" · "}
                  <button type="button" className="text-primary hover:underline" onClick={() => restore.mutate(row.revisionNumber)} disabled={restore.isPending}>
                    {t("restore")}
                  </button>
                </>
              ) : null}
            </div>
          </li>
        ))}
      </ul>
      {!all && items.length > HISTORY_SHOWN ? (
        <button type="button" className="mt-1 text-[12px] text-primary hover:underline" onClick={() => setAll(true)}>
          {t("seeAll", { count: items.length })}
        </button>
      ) : null}
    </div>
  );
}

const fieldClass = "w-full rounded-md border border-border bg-background px-2 py-1 text-[13px]";

/** The person rewrites the mission. The reason is optional for the person. */
function ChangeMissionForm({ documentId, body, onDone }: { documentId: string; body: string; onDone: () => void }) {
  const company = useCompany();
  const t = useTranslations("mission");
  const revise = useReviseDocument(company.id, documentId);
  const errorMessage = useApiErrorMessage();
  const [text, setText] = useState(body);
  const [reason, setReason] = useState("");
  const textId = `mission-text-${documentId}`;
  const reasonId = `mission-reason-${documentId}`;
  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        revise.mutate({ body: text, ...(reason.trim() === "" ? {} : { summary: reason.trim() }) }, { onSuccess: onDone });
      }}
    >
      <Label htmlFor={textId}>{t("missionText")}</Label>
      <Textarea id={textId} value={text} onChange={(event) => setText(event.target.value)} rows={14} className="font-mono text-[12.5px]" />
      <Label htmlFor={reasonId}>{t("why")}</Label>
      <input id={reasonId} className={fieldClass} value={reason} onChange={(event) => setReason(event.target.value)} />
      {revise.error ? (
        <p role="alert" className="text-[12px] text-danger">
          {errorMessage(revise.error)}
        </p>
      ) : null}
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={revise.isPending || text === body}>
          {t("save")}
        </Button>
        <Button type="button" size="sm" variant="outline" onClick={onDone}>
          {t("cancel")}
        </Button>
      </div>
    </form>
  );
}
