"use client";

import { ChevronDown, ChevronUp, X } from "lucide-react";
import { useTranslations } from "next-intl";
import type { ToolPolicy } from "@hindsight-os/shared";
import { Badge, IconButton, TableCell, TableRow } from "@hindsight-os/ui";
import { describePolicy, type DescribablePolicy, type PolicyNames } from "@/lib/tool-policies";

/**
 * One rule as one line of English. The key and its placeholders come from the pure `describePolicy`; the two
 * placeholders that are stored values rather than names — the effect and the window — are looked up here, so the
 * words live in `en.json` and the function that picks the sentence stays testable without a renderer.
 */
export function usePolicySentence(): (policy: DescribablePolicy, names?: PolicyNames) => string {
  const t = useTranslations("tools");
  return (policy, names) => {
    const { key, params } = describePolicy(policy, names);
    const { risk, window, ...rest } = params;
    return t(key, { ...rest, ...(risk ? { risk: t(`riskVerb.${risk}`) } : {}), ...(window ? { window: t(`window.${window}`) } : {}) });
  };
}

/**
 * One rule in the rulebook. The row's position *is* its priority, so the only ordering control is moving it: two
 * buttons rather than a drag handle, because a rank an operator types is a field they have to invent and a drag
 * handle is unreachable from a keyboard and untestable in jsdom.
 */
export function PolicyRow({
  policy,
  names,
  index,
  total,
  onMove,
  onRemove,
  busy,
}: {
  policy: ToolPolicy;
  names: PolicyNames;
  index: number;
  total: number;
  onMove: (from: number, to: number) => void;
  onRemove: (policy: ToolPolicy) => void;
  busy: boolean;
}) {
  const t = useTranslations("tools");
  const sentence = usePolicySentence();
  return (
    <TableRow>
      <TableCell className="w-[76px] text-[12px] tabular-nums text-muted-foreground">
        <span className="flex items-center gap-0.5">
          {index + 1}
          <IconButton aria-label={t("rules.moveUp", { name: policy.name })} variant="ghost" disabled={busy || index === 0} onClick={() => onMove(index, index - 1)}>
            <ChevronUp />
          </IconButton>
          <IconButton aria-label={t("rules.moveDown", { name: policy.name })} variant="ghost" disabled={busy || index === total - 1} onClick={() => onMove(index, index + 1)}>
            <ChevronDown />
          </IconButton>
        </span>
      </TableCell>
      <TableCell className="text-[13px] text-foreground">{policy.name}</TableCell>
      <TableCell className="text-[13px] text-muted-foreground">{sentence(policy, names)}</TableCell>
      <TableCell className="w-[96px]">
        <span className="flex items-center justify-end gap-1">
          {policy.enabled ? null : <Badge variant="neutral">{t("rules.off")}</Badge>}
          <IconButton aria-label={t("rules.remove", { name: policy.name })} variant="ghost" disabled={busy} onClick={() => onRemove(policy)}>
            <X />
          </IconButton>
        </span>
      </TableCell>
    </TableRow>
  );
}
