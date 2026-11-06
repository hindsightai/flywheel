"use client";

import { useContext, useState, type KeyboardEvent } from "react";
import { useMutation } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import type { TaskDetail } from "@hindsight-os/shared";
import { Button, Input } from "@hindsight-os/ui";
import { useApiErrorMessage } from "@/lib/api/errors";
import { fetchTaskByIdentifier } from "@/lib/api/tasks";
import { CompanyContext } from "@/components/company-context";

/**
 * Picks a task by identifier (spec vocabulary: OPS-12) through GET .../tasks/by-identifier. Not a <form>,
 * so it can sit inside the Create task dialog's form; Enter in the input resolves the identifier.
 *
 * P24: the placeholder names what goes in the box and gives an identifier with the organization's own key.
 */
export function TaskPicker({ companyId, onPick, excludeId, actionLabel, inputLabel, kind = "task" }: { companyId: string; onPick: (task: TaskDetail) => void; excludeId?: string | undefined; actionLabel: string; inputLabel: string; kind?: "task" | "parent" }) {
  const t = useTranslations("tasks.picker");
  const example = `${useContext(CompanyContext)?.taskKey ?? "ACME"}-3`;
  const message = useApiErrorMessage();
  const [identifier, setIdentifier] = useState("");
  const [self, setSelf] = useState(false);
  const lookup = useMutation({ mutationFn: (value: string) => fetchTaskByIdentifier(companyId, value.trim().toUpperCase()) });

  const resolve = () => {
    if (!identifier.trim() || lookup.isPending) return;
    lookup.mutate(identifier, {
      onSuccess: (found) => {
        if (found.id === excludeId) {
          setSelf(true);
          return;
        }
        onPick(found);
        setIdentifier("");
        lookup.reset();
      },
    });
  };
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter") {
      event.preventDefault();
      resolve();
    }
  };

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex gap-2">
        <Input
          aria-label={inputLabel}
          value={identifier}
          onChange={(event) => {
            setSelf(false);
            setIdentifier(event.target.value);
          }}
          onKeyDown={onKeyDown}
          placeholder={t(kind === "parent" ? "parentPlaceholder" : "placeholder", { example })}
          className="font-mono"
        />
        <Button type="button" variant="outline" size="sm" onClick={resolve} disabled={!identifier.trim() || lookup.isPending}>
          {actionLabel}
        </Button>
      </div>
      {self || lookup.error ? (
        <p role="alert" className="text-[12px] leading-[17px] text-danger-text">
          {self ? t("self") : message(lookup.error)}
        </p>
      ) : null}
    </div>
  );
}
