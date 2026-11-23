"use client";

import { useId, useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import type { TeamInstruction } from "@hindsight-os/shared";
import { Button, Label, SectionLabel, Textarea } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { useApiErrorMessage } from "@/lib/api/errors";
import { useCan } from "@/lib/api/me";
import { useAddTeamInstruction, useEditTeamInstruction, useRemoveTeamInstruction, useTeamInstructions } from "@/lib/api/team-instructions";
import { useCompany } from "@/components/company-context";
import { companyHref } from "@/components/nav-items";
import { formatDay } from "@/lib/format";

/**
 * Plan Task B4: the lines that say how the team works, on the team's settings, next to the rules it learned.
 *
 * Each line shows the person's quote, who said it and the date. A person with `skills:write` adds, edits and
 * removes a line. An edit changes the text and keeps the quote and the date.
 */
export function TeamInstructions({ teamId }: { teamId: string }) {
  const company = useCompany();
  const t = useTranslations("teams.instructions");
  const errorMessage = useApiErrorMessage();
  const list = useTeamInstructions(company.id, teamId);
  const canWrite = useCan(company.id, "skills:write");
  const titleId = useId();
  const items = list.data?.items ?? [];

  return (
    <section data-testid="team-instructions" aria-labelledby={titleId} className="flex min-w-0 flex-col gap-3">
      <SectionLabel id={titleId} count={list.data ? items.length : undefined}>
        {t("title")}
      </SectionLabel>
      <p className="max-w-[65ch] text-[13px] text-muted-foreground">{t("note")}</p>
      {list.error ? (
        <p role="alert" className="text-[13px] text-danger-text">
          {t("loadFailed", { reason: errorMessage(list.error) })}
        </p>
      ) : list.isPending ? null : items.length === 0 ? (
        <div className="flex flex-col gap-1 rounded-xl border border-dashed border-border px-5 py-4">
          <p className="text-[13px] font-medium text-foreground">{t("empty")}</p>
          <p className="text-[13px] text-muted-foreground">{t("emptyHint")}</p>
        </div>
      ) : (
        <ul aria-labelledby={titleId} className="flex flex-col divide-y divide-border rounded-xl border border-border bg-card">
          {items.map((line) => (
            <InstructionRow key={line.id} line={line} teamId={teamId} canWrite={canWrite} />
          ))}
        </ul>
      )}
      {canWrite ? <AddForm teamId={teamId} /> : null}
    </section>
  );
}

function InstructionRow({ line, teamId, canWrite }: { line: TeamInstruction; teamId: string; canWrite: boolean }) {
  const company = useCompany();
  const t = useTranslations("teams.instructions");
  const remove = useRemoveTeamInstruction(company.id, teamId);
  const [editing, setEditing] = useState(false);
  // "Said it" belongs to a line with the person's words. A line the person typed here gives the date it was added.
  const date = formatDay(line.createdAt);
  const said = line.quote && line.personName ? t("saidBy", { name: line.personName, date }) : line.personName ? t("addedBy", { name: line.personName, date }) : t("addedOn", { date });

  return (
    <li className="flex flex-col gap-2 px-4 py-4 sm:px-5" data-testid="team-instruction">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between sm:gap-3">
        <p className="min-w-0 flex-1 text-[15px] leading-6 text-foreground break-words">{line.text}</p>
        {canWrite && !editing ? (
          <div className="flex shrink-0 gap-2">
            <Button size="sm" variant="outline" onClick={() => setEditing(true)} aria-label={t("editLabel", { line: line.text })}>
              {t("edit")}
            </Button>
            <Button size="sm" variant="outline" onClick={() => remove.mutate(line.id)} disabled={remove.isPending} aria-label={t("removeLabel", { line: line.text })}>
              {t("remove")}
            </Button>
          </div>
        ) : null}
      </div>
      {/* Plan Task F3: the run prompt holds the newest lines that fit in its cap. The server says which lines those are. */}
      <p className="text-[12px] text-muted-foreground">{line.read ? t("readBy") : t("notRead")}</p>
      {line.quote ? (
        line.link?.kind === "task" ? (
          <Link href={companyHref(company.slug, `tasks/${line.link.identifier}`)} className="self-start text-[13px] italic text-muted-foreground underline-offset-4 [overflow-wrap:anywhere] hover:text-foreground hover:underline">
            {t("quote", { quote: line.quote })}
          </Link>
        ) : (
          <p className="text-[13px] italic text-muted-foreground [overflow-wrap:anywhere]">{t("quote", { quote: line.quote })}</p>
        )
      ) : null}
      <p className="text-[12px] tabular-nums text-muted-foreground">{said}</p>
      {editing ? <EditForm line={line} teamId={teamId} onDone={() => setEditing(false)} /> : null}
    </li>
  );
}

function EditForm({ line, teamId, onDone }: { line: TeamInstruction; teamId: string; onDone: () => void }) {
  const company = useCompany();
  const t = useTranslations("teams.instructions");
  const edit = useEditTeamInstruction(company.id, teamId);
  const id = useId();
  const [text, setText] = useState(line.text);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (text.trim() === line.text) return onDone();
    edit.mutate({ id: line.id, text: text.trim() }, { onSuccess: onDone });
  };
  return (
    <form onSubmit={submit} className="flex flex-col gap-3 pt-1">
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={`${id}-text`}>{t("lineLabel")}</Label>
        <Textarea id={`${id}-text`} value={text} onChange={(event) => setText(event.target.value)} rows={2} maxLength={500} autoFocus />
      </div>
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={edit.isPending || text.trim() === ""}>
          {t("save")}
        </Button>
        <Button type="button" size="sm" variant="outline" onClick={onDone}>
          {t("cancel")}
        </Button>
      </div>
    </form>
  );
}

function AddForm({ teamId }: { teamId: string }) {
  const company = useCompany();
  const t = useTranslations("teams.instructions");
  const add = useAddTeamInstruction(company.id, teamId);
  const id = useId();
  const [text, setText] = useState("");
  const submit = (event: FormEvent) => {
    event.preventDefault();
    add.mutate(text.trim(), { onSuccess: () => setText("") });
  };
  return (
    <form onSubmit={submit} className="flex flex-col gap-2">
      <Label htmlFor={`${id}-new`}>{t("addLabel")}</Label>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start">
        <Textarea id={`${id}-new`} value={text} onChange={(event) => setText(event.target.value)} rows={2} maxLength={500} className="min-w-0 flex-1" />
        <Button type="submit" disabled={add.isPending || text.trim() === ""} className="self-start">
          {t("add")}
        </Button>
      </div>
    </form>
  );
}
