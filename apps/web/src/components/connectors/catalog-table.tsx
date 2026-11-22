"use client";

import { useTranslations } from "next-intl";
import { toolDisplayName, type ToolCatalogEntry, type ToolRiskLevel } from "@hindsight-os/shared";
import { Badge, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@hindsight-os/ui";

const RISK_TONE: Record<ToolRiskLevel, "neutral" | "warning" | "destructive"> = { read: "neutral", write: "warning", destructive: "destructive" };

/**
 * Exactly what this connection can reach, one row per tool, with the effect each one has. The server derives the
 * effect from the tool's annotations and its name on each refresh. Nobody sets it here. The person sets what a
 * call of the tool does on the Tools page.
 *
 * In its own `overflow-x` container: a table of tool names is the one thing on this page wider than a phone.
 */
export function CatalogTable({ entries }: { entries: ToolCatalogEntry[] }) {
  const t = useTranslations("connectors");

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
                <span className="block text-foreground">{entry.title ?? toolDisplayName(entry.toolName)}</span>
              </TableCell>
              <TableCell className="text-[13px] text-muted-foreground">{entry.description}</TableCell>
              <TableCell>
                <Badge variant={RISK_TONE[entry.riskLevel]}>{t(`risk.${entry.riskLevel}`)}</Badge>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}
