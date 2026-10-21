"use client";

import { useTranslations } from "next-intl";
import { TOOL_RISK_LEVELS, type ToolCatalogEntry, type ToolRiskLevel } from "@hindsight-os/shared";
import { Badge, Select, SelectContent, SelectItem, SelectTrigger, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@hindsight-os/ui";
import { usePatchCatalogEntry } from "@/lib/api/tool-access";
import { useErrorToast } from "@/lib/api/errors";

const RISK_TONE: Record<ToolRiskLevel, "neutral" | "warning" | "destructive"> = { read: "neutral", write: "warning", destructive: "destructive" };

/**
 * Exactly what this connection can reach, one row per tool, with the effect each one has. The effect is derived
 * from the tool's own name and read-only hint when the catalog is read — nobody types it — but the operator can
 * correct it, because they know what a tool in their workspace really does and the policy reads this column.
 *
 * In its own `overflow-x` container: a table of tool names is the one thing on this page wider than a phone.
 */
export function CatalogTable({ companyId, connectionId, entries }: { companyId: string; connectionId: string; entries: ToolCatalogEntry[] }) {
  const t = useTranslations("connectors");
  const toastError = useErrorToast();
  const patch = usePatchCatalogEntry(companyId, connectionId);

  if (entries.length === 0) return <p className="text-[13px] leading-[19px] text-muted-foreground">{t("catalog.empty")}</p>;

  return (
    <div className="overflow-x-auto">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t("catalog.columns.tool")}</TableHead>
            <TableHead>{t("catalog.columns.does")}</TableHead>
            <TableHead>{t("catalog.columns.risk")}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {entries.map((entry) => (
            <TableRow key={entry.id}>
              <TableCell className="text-[13px]">
                <span className="block text-foreground">{entry.title ?? entry.toolName}</span>
                <span className="block font-mono text-[12px] text-muted-foreground">{entry.name}</span>
              </TableCell>
              <TableCell className="text-[13px] text-muted-foreground">{entry.description}</TableCell>
              <TableCell>
                {/* The badge is the control: one reading of the effect per row, and correcting it is a click on it. */}
                <Select
                  value={entry.riskLevel}
                  onValueChange={(value) => {
                    const next = TOOL_RISK_LEVELS.find((level) => level === value);
                    if (!next || next === entry.riskLevel) return;
                    patch.mutate({ entryId: entry.id, riskLevel: next }, { onError: (err) => toastError(err) });
                  }}
                >
                  <SelectTrigger aria-label={t("catalog.riskLabel", { tool: entry.name })} className="w-auto gap-2 border-transparent bg-transparent px-1">
                    <Badge variant={RISK_TONE[entry.riskLevel]}>{t(`risk.${entry.riskLevel}`)}</Badge>
                  </SelectTrigger>
                  <SelectContent>
                    {TOOL_RISK_LEVELS.map((level) => (
                      <SelectItem key={level} value={level}>
                        {t(`risk.${level}`)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}
