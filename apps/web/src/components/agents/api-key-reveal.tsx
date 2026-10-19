"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import type { Agent } from "@hindsight-os/shared";
import { Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, Input } from "@hindsight-os/ui";
import { useAgentKeys, useIssueAgentKey } from "@/lib/api/agent-keys";

/** The agent page's "API keys" row: the count of standing keys, and "New key", which reveals the plaintext once and then forgets it. */
export function ApiKeysRow({ agent }: { agent: Agent }) {
  const t = useTranslations("agents.keys");
  const keys = useAgentKeys(agent.companyId, agent.id);
  const issue = useIssueAgentKey(agent.companyId, agent.id);
  const [token, setToken] = useState<string | null>(null);
  const active = (keys.data ?? []).filter((k) => k.revokedAt === null).length;
  return (
    <div className="flex items-center justify-between gap-2 text-[13px]">
      <span className="text-muted-foreground">{t("count", { count: active })}</span>
      <Button variant="ghost" size="sm" disabled={issue.isPending || agent.status === "retired"} onClick={() => issue.mutate("manual", { onSuccess: (issued) => setToken(issued.token) })}>
        {t("new")}
      </Button>
      <Dialog open={token !== null} onOpenChange={(open) => !open && setToken(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("heading", { name: agent.name })}</DialogTitle>
            <DialogDescription>{t("once")}</DialogDescription>
          </DialogHeader>
          <Input readOnly value={token ?? ""} aria-label={t("heading", { name: agent.name })} className="font-mono text-[12px]" />
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => {
                if (token) void navigator.clipboard.writeText(token).then(() => toast.success(t("copied")));
              }}
            >
              {t("copy")}
            </Button>
            <Button variant="ghost" onClick={() => setToken(null)}>
              {t("done")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
