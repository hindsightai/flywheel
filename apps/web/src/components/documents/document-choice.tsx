"use client";

import { useTranslations } from "next-intl";
import { PLAN_DOCUMENT } from "@hindsight-os/shared";
import { Checkbox } from "@hindsight-os/ui";
import { ErrorState } from "@/components/error-state";
import { useDocuments } from "@/lib/api/documents";
import { formatCount } from "@/lib/format";

/**
 * The documents of a business function as checkboxes, each with its size. The caller holds the checked ids.
 *
 * A checked document goes to the end of the list, because the prompt prints the documents in the order of the list.
 * The plan of the function is in every prompt of its tasks, so the list leaves it out.
 */
export function DocumentChoice({ companyId, pipelineId, chosen, onChange, name }: { companyId: string; pipelineId: string; chosen: readonly string[]; onChange: (documentIds: string[]) => void; name: string }) {
  const t = useTranslations("documents.choice");
  const documents = useDocuments(companyId, { ownerKind: "pipeline", ownerId: pipelineId });
  if (documents.isError) return <ErrorState error={documents.error} onRetry={() => void documents.refetch()} />;
  if (documents.isPending) return null;
  const listed = documents.data.filter((doc) => doc.key !== PLAN_DOCUMENT.key);
  const other = chosen.filter((id) => !listed.some((doc) => doc.id === id)).length;
  const toggle = (id: string, on: boolean) => onChange([...chosen.filter((one) => one !== id), ...(on ? [id] : [])]);

  return (
    <div className="flex flex-col gap-1.5" data-testid={`${name}-documents`}>
      {listed.length === 0 ? (
        <p className="text-[13px] text-muted-foreground">{t("none")}</p>
      ) : (
        <ul className="max-h-[240px] divide-y divide-border overflow-y-auto overscroll-contain rounded-md border border-border">
          {listed.map((doc) => {
            const id = `${name}-document-${doc.id}`;
            return (
              <li key={doc.id}>
                <label htmlFor={id} className="flex cursor-pointer items-center gap-3 px-3 py-2 hover:bg-muted/40">
                  <Checkbox id={id} checked={chosen.includes(doc.id)} aria-labelledby={`${id}-title`} aria-describedby={`${id}-size`} onCheckedChange={(next) => toggle(doc.id, next === true)} />
                  <span id={`${id}-title`} className="min-w-0 flex-1 truncate text-[13px] font-medium text-foreground">
                    {doc.title}
                  </span>
                  <span id={`${id}-size`} className="shrink-0 text-[12px] tabular-nums text-muted-foreground">
                    {t("size", { chars: formatCount(doc.chars) })}
                  </span>
                </label>
              </li>
            );
          })}
        </ul>
      )}
      {other > 0 ? <p className="text-[12px] text-muted-foreground">{t("other", { count: other })}</p> : null}
    </div>
  );
}
