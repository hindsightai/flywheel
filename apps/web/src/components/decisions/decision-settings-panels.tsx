"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Badge, Button, Card, CardContent, Input, Label, Switch } from "@hindsight-os/ui";
import {
  decisionExportHref,
  useApplyArchiveProposal,
  useArchiveProposal,
  useCreateDecisionExample,
  useDecisionExamples,
  useDecisionExportPreview,
  useDecisionModel,
  useDecisionModelAvailability,
  useDecisionModelHistory,
  useDecisionRetention,
  useDeleteDecisionExample,
  usePatchDecisionExample,
  usePatchDecisionRetention,
  usePutDecisionModel,
  useTestDecisionModel,
} from "@/lib/api/decisions";
import { Disclosure } from "@/components/disclosure";
import { formatDateTime } from "@/lib/format";

/** The three panels behind the list: how long answers stay, who writes the summary, and what was learned. */
export function DecisionSettingsPanels({ companyId }: { companyId: string }) {
  return (
    <>
      <RetentionPanel companyId={companyId} />
      <ModelPanel companyId={companyId} />
      <ExamplesPanel companyId={companyId} />
    </>
  );
}

/**
 * How long answered decisions keep filling the list.
 *
 * The proposal is shown before anything is hidden. Archiving somebody's work for them on a timer nobody set
 * is how things get lost, so `autoArchive` is off until a person turns it on, and the panel says what the
 * horizon would catch before it catches it.
 */
function RetentionPanel({ companyId }: { companyId: string }) {
  const t = useTranslations("decisions");
  const retention = useDecisionRetention(companyId);
  const patch = usePatchDecisionRetention(companyId);
  const apply = useApplyArchiveProposal(companyId);
  const [open, setOpen] = useState(false);
  const proposal = useArchiveProposal(companyId, open);
  const [days, setDays] = useState<string | null>(null);

  const value = days ?? String(retention.data?.keepDecidedDays ?? 90);

  return (
    <Card>
      <CardContent className="flex flex-col gap-4 p-[21px]">
        <h2 className="text-[15px] font-medium text-foreground">{t("retention.title")}</h2>
        <div className="flex flex-wrap items-end gap-3">
          <div className="flex w-[120px] flex-col gap-1.5">
            <Label htmlFor="retention-days">{t("retention.keepDays")}</Label>
            <Input id="retention-days" type="number" min={1} max={3650} value={value} onChange={(event) => setDays(event.target.value)} />
          </div>
          <Button
            variant="outline"
            disabled={patch.isPending}
            onClick={() => {
              const parsed = Number.parseInt(value, 10);
              if (!Number.isFinite(parsed) || parsed < 1) return;
              patch.mutate({ keepDecidedDays: parsed }, { onSuccess: () => toast.success(t("retention.saved")) });
            }}
          >
            {t("examples.save")}
          </Button>
          <div className="flex-1" />
          <label className="flex items-center gap-2 text-[13px] text-foreground">
            <Switch
              checked={retention.data?.autoArchive ?? false}
              aria-label={t("retention.autoArchive")}
              onCheckedChange={(checked) => patch.mutate({ autoArchive: checked }, { onSuccess: () => toast.success(t("retention.saved")) })}
            />
            {t("retention.autoArchive")}
          </label>
        </div>
        <p className="text-[12px] text-muted-foreground">{t("retention.autoArchiveHint")}</p>

        {/* Opening the fold is what asks for the proposal: it is a query over every decided decision. */}
        <div className="flex flex-col gap-2">
          <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="w-fit text-[13px] font-medium text-muted-foreground hover:text-foreground">
            {t("retention.proposal")}
          </button>
          {open ? (
            <div className="flex flex-wrap items-center gap-3">
              <p className="text-[13px] text-foreground">{t("retention.proposalCount", { count: proposal.data?.items.length ?? 0 })}</p>
              <div className="flex-1" />
              <Button
                variant="outline"
                size="sm"
                disabled={apply.isPending || (proposal.data?.items.length ?? 0) === 0}
                onClick={() => apply.mutate(undefined, { onSuccess: (result) => toast.success(t("retention.archived", { count: result.archived })) })}
              >
                {t("retention.archiveNow")}
              </Button>
            </div>
          ) : null}
        </div>
      </CardContent>
    </Card>
  );
}

/**
 * Which harness writes the one-line summary.
 *
 * Paperclip asks for a provider, a model and a key. This asks for none of those: the instance already has a
 * configured harness with its credential entered once, and a second credential to summarise a sentence would
 * be a step that buys nothing. Nothing chosen is the default, and everything else still works.
 */
function ModelPanel({ companyId }: { companyId: string }) {
  const t = useTranslations("decisions");
  const setting = useDecisionModel(companyId);
  const availability = useDecisionModelAvailability(companyId);
  const put = usePutDecisionModel(companyId);
  const test = useTestDecisionModel(companyId);
  const [historyOpen, setHistoryOpen] = useState(false);
  const history = useDecisionModelHistory(companyId, historyOpen);
  const [model, setModel] = useState("");

  return (
    <Card>
      <CardContent className="flex flex-col gap-4 p-[21px]">
        <h2 className="text-[15px] font-medium text-foreground">{t("model.title")}</h2>
        <p className="text-[12px] text-muted-foreground">{t("model.hint")}</p>
        <p className="text-[13px] text-foreground" data-testid="decision-model-current">
          {setting.data?.current ? `${setting.data.current.harnessKind}${setting.data.current.model ? ` · ${setting.data.current.model}` : ""}` : t("model.none")}
        </p>

        <div className="flex flex-col gap-2">
          <div className="flex w-full max-w-[280px] flex-col gap-1.5">
            <Label htmlFor="decision-model">{t("model.modelField")}</Label>
            <Input id="decision-model" value={model} onChange={(event) => setModel(event.target.value)} placeholder={t("model.modelHint")} maxLength={120} />
          </div>
          <ul className="flex flex-col gap-2">
            {(availability.data?.items ?? []).map((item) => (
              <li key={item.harnessKind} className="flex flex-wrap items-center gap-3">
                <span className="text-[13px] text-foreground">{item.label}</span>
                <span className="font-mono text-[11px] text-muted-foreground">{item.harnessKind}</span>
                <Badge variant={item.configured ? "success" : "neutral"}>{item.configured ? t("model.configured") : t("model.notReady")}</Badge>
                <div className="flex-1" />
                <Button
                  variant="outline"
                  size="sm"
                  disabled={put.isPending}
                  onClick={() => put.mutate({ harnessKind: item.harnessKind, model: model.trim() === "" ? null : model.trim(), note: "" }, { onSuccess: () => toast.success(t("model.chosen")) })}
                >
                  {t("model.choose")}
                </Button>
              </li>
            ))}
          </ul>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <Button variant="outline" size="sm" disabled={test.isPending} onClick={() => test.mutate()}>
            {t("model.test")}
          </Button>
          {/*
            * The answer stays on the panel rather than only in a toast. A toast is gone in four seconds, and
            * "that harness is not configured on this instance" is a sentence somebody needs while they go and
            * fix it.
            */}
          {test.data ? (
            <span className="text-[12px] text-foreground" data-testid="decision-model-test">
              {t(`model.result.${test.data.reason}`)}
            </span>
          ) : null}
          <button type="button" aria-expanded={historyOpen} onClick={() => setHistoryOpen(!historyOpen)} className="text-[13px] font-medium text-muted-foreground hover:text-foreground">
            {t("model.history")}
          </button>
        </div>
        {historyOpen ? (
          <ul className="flex flex-col gap-1">
            {(history.data?.items ?? []).map((item) => (
              <li key={item.chosenAt} className="text-[12px] text-muted-foreground">
                <span className="font-mono">{item.harnessKind}</span> · {t("model.chosenAt", { when: formatDateTime(item.chosenAt) })}
                {item.note ? ` · ${item.note}` : ""}
              </li>
            ))}
          </ul>
        ) : null}
      </CardContent>
    </Card>
  );
}

/**
 * What was learned: the question, the answer, and the sentence behind it.
 *
 * Answering a decision writes one of these, and the export carries the text and no ids — an export full of
 * uuids from an instance somebody no longer runs is a file nothing can read.
 */
function ExamplesPanel({ companyId }: { companyId: string }) {
  const t = useTranslations("decisions");
  const [open, setOpen] = useState(false);
  const examples = useDecisionExamples(companyId, open);
  const preview = useDecisionExportPreview(companyId, open);
  const create = useCreateDecisionExample(companyId);
  const patch = usePatchDecisionExample(companyId);
  const forget = useDeleteDecisionExample(companyId);
  const [question, setQuestion] = useState("");
  const [answer, setAnswer] = useState("");
  const [reason, setReason] = useState("");
  const [editing, setEditing] = useState<{ id: string; reason: string } | null>(null);

  return (
    <Card>
      <CardContent className="flex flex-col gap-4 p-[21px]">
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="w-fit text-[15px] font-medium text-foreground">
          {t("examples.title")}
        </button>
        {open ? (
          <>
            <p className="text-[12px] text-muted-foreground">{t("examples.hint")}</p>
            {examples.data && examples.data.items.length === 0 ? <p className="text-[13px] text-muted-foreground">{t("examples.empty")}</p> : null}
            <ul className="flex flex-col gap-2">
              {(examples.data?.items ?? []).map((example) => (
                <li key={example.id} className="flex flex-col gap-1 border-b border-border/40 pb-2 last:border-b-0">
                  <p className="text-[13px] text-foreground">{example.question}</p>
                  <p className="text-[12px] text-muted-foreground">
                    {example.chosenLabel}
                    {example.reason ? ` — ${example.reason}` : ""}
                  </p>
                  {editing?.id === example.id ? (
                    <div className="flex flex-wrap items-end gap-2">
                      <Input value={editing.reason} aria-label={t("examples.reason")} onChange={(event) => setEditing({ id: example.id, reason: event.target.value })} maxLength={500} />
                      <Button
                        variant="default"
                        size="sm"
                        disabled={patch.isPending}
                        onClick={() => patch.mutate({ exampleId: example.id, patch: { reason: editing.reason } }, { onSuccess: () => setEditing(null) })}
                      >
                        {t("examples.save")}
                      </Button>
                    </div>
                  ) : (
                    <div className="flex items-center gap-2">
                      <Button variant="outline" size="sm" onClick={() => setEditing({ id: example.id, reason: example.reason })}>
                        {t("examples.edit")}
                      </Button>
                      <Button variant="outline" size="sm" disabled={forget.isPending} onClick={() => forget.mutate(example.id, { onSuccess: () => toast.success(t("examples.forgotten")) })}>
                        {t("examples.forget")}
                      </Button>
                    </div>
                  )}
                </li>
              ))}
            </ul>

            <Disclosure label={t("examples.add")}>
              <div className="flex flex-col gap-3">
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="example-question">{t("examples.question")}</Label>
                  <Input id="example-question" value={question} onChange={(event) => setQuestion(event.target.value)} maxLength={200} />
                </div>
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="example-answer">{t("examples.answer")}</Label>
                  <Input id="example-answer" value={answer} onChange={(event) => setAnswer(event.target.value)} maxLength={120} />
                </div>
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="example-reason">{t("examples.reason")}</Label>
                  <Input id="example-reason" value={reason} onChange={(event) => setReason(event.target.value)} maxLength={500} />
                </div>
                <Button
                  variant="default"
                  disabled={!question.trim() || !answer.trim() || create.isPending}
                  onClick={() =>
                    create.mutate(
                      { question: question.trim(), detail: "", chosenLabel: answer.trim(), reason: reason.trim() },
                      {
                        onSuccess: () => {
                          setQuestion("");
                          setAnswer("");
                          setReason("");
                          toast.success(t("examples.added"));
                        },
                      },
                    )
                  }
                >
                  {t("examples.add")}
                </Button>
              </div>
            </Disclosure>

            <div className="flex flex-wrap items-center gap-3">
              {/* A plain link, so the browser saves the file instead of a fetch holding it in memory. */}
              <a href={decisionExportHref(companyId)} download className="text-[13px] text-foreground hover:underline">
                {t("examples.export")}
              </a>
              {preview.data ? <span className="text-[12px] text-muted-foreground">{t("examples.previewTotal", { count: preview.data.total })}</span> : null}
            </div>
            {preview.data && preview.data.lines.length > 0 ? (
              <pre className="overflow-x-auto rounded-md bg-muted/40 p-3 font-mono text-[11px] text-muted-foreground">{preview.data.lines.join("\n")}</pre>
            ) : null}
          </>
        ) : null}
      </CardContent>
    </Card>
  );
}
