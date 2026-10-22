"use client";

import { useTranslations } from "next-intl";
import type { Plugin } from "@hindsight-os/shared";
import { Badge } from "@hindsight-os/ui";

/** Where a plugin stands, in one word; `error` also says the worker is down. */
export function PluginStatusBadge({ plugin }: { plugin: Pick<Plugin, "status" | "workerRunning"> }) {
  const t = useTranslations("plugins.status");
  const variant = plugin.status === "enabled" ? "default" : plugin.status === "error" ? "destructive" : "outline";
  return (
    <Badge variant={variant} data-testid="plugin-status">
      {t(plugin.status)}
      {plugin.status === "enabled" && !plugin.workerRunning ? ` · ${t("workerDown")}` : ""}
    </Badge>
  );
}
