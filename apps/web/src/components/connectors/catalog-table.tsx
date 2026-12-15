"use client";

import { useTranslations } from "next-intl";
import { READ_VERBS, toolDisplayName, type ToolCatalogEntry, type ToolPermissionSetting } from "@hindsight-os/shared";
import { Badge, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { useToolPermissions } from "@/lib/api/tool-permissions";
import { useCompany } from "@/components/company-context";
import { PermissionControls } from "@/components/tools/permission-table";

type Effect = "read" | "write" | "delete" | "spend" | "publish";

const EFFECT_TONE: Record<Effect, "neutral" | "warning" | "destructive"> = { read: "neutral", write: "neutral", delete: "destructive", spend: "warning", publish: "warning" };

/**
 * What a tool does, in one word. The server reads a delete, a spend or a publish from the tool's annotations and its
 * name. Any other tool reads or writes, as its stored label says.
 */
function effectOf(entry: ToolCatalogEntry, setting: ToolPermissionSetting | undefined): Effect | null {
  const effect = setting?.effect;
  if (effect === "delete" || effect === "spend" || effect === "publish") return effect;
  if (entry.readOnlyHint === false && entry.riskLevel === "read") return null;
  if (entry.riskLevel === "read") {
    const verb = entry.toolName.toLowerCase().split(/[_-]/u)[0];
    return entry.readOnlyHint || READ_VERBS.some((word) => word === verb) ? "read" : null;
  }
  // With no setting to read, a stored label `destructive` counts as a delete, as the server reads it.
  return entry.riskLevel === "destructive" && setting === undefined ? "delete" : "write";
}

/**
 * Task C3: what this connection can reach, one row per tool. Each row says what the tool does, its effect, and its
 * permission for every team. The server derives the effect on each refresh, and nobody sets it here. The permission
 * menu is the same control as the organization's Tools page.
 *
 * A Composio execute tool has no permission of its own: each tool that it runs has one. Its row links to the Tools
 * page.
 *
 * In its own `overflow-x` container: a table of tool names is the one thing on this page wider than a phone.
 */
export function CatalogTable({ entries, connectionId }: { entries: ToolCatalogEntry[]; connectionId: string }) {
  const company = useCompany();
  const t = useTranslations("connectors");
  const permissions = useToolPermissions(company.id, null);

  if (entries.length === 0) return <p className="text-[13px] leading-[19px] text-muted-foreground">{t("catalog.empty")}</p>;

  const connection = permissions.data?.items.find((one) => one.connectionId === connectionId);
  // The server writes a Composio tool name in upper case. Any other tool keeps its exact name, and two names that
  // differ only in case are two tools.
  const keyOf = connection?.applicationKey === "composio" ? (name: string) => name.toUpperCase() : (name: string) => name;
  const settings = new Map((connection?.tools ?? []).map((tool) => [keyOf(tool.toolName), tool]));

  return (
    <div className="overflow-x-auto">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t("catalog.columns.tool")}</TableHead>
            <TableHead>{t("catalog.columns.does")}</TableHead>
            <TableHead>{t("catalog.columns.risk")}</TableHead>
            <TableHead>{t("catalog.columns.permission")}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {entries.map((entry) => {
            const setting = settings.get(keyOf(entry.toolName));
            const effect = effectOf(entry, setting);
            return (
              <TableRow key={entry.id} data-testid="catalog-row" data-tool={entry.toolName}>
                <TableCell className="text-[13px]">
                  <span className="block text-foreground">{entry.title ?? toolDisplayName(entry.toolName)}</span>
                </TableCell>
                <TableCell className="text-[13px] text-muted-foreground">{entry.description}</TableCell>
                <TableCell>
                  {effect ? <Badge variant={EFFECT_TONE[effect]}>{t(`effect.${effect}`)}</Badge> : (setting?.phrase ?? toolDisplayName(entry.toolName))}
                </TableCell>
                <TableCell>
                  {setting && connection ? (
                    <div className="flex min-w-[172px] flex-col gap-1.5">
                      <PermissionControls connection={connection} tool={setting} businessFunctionId={null} canChange={false} />
                    </div>
                  ) : permissions.isPending ? null : (
                    <Link href={`/c/${company.slug}/settings/tools`} className="text-[12px] text-primary hover:underline">
                      {t("catalog.setOnTools")}
                    </Link>
                  )}
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </div>
  );
}
