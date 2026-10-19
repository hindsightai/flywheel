"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import type { Agent } from "@hindsight-os/shared";
import { Button, Card, CardContent, CardDescription, CardHeader, CardTitle, Label, Textarea } from "@hindsight-os/ui";
import { usePatchAgent } from "@/lib/api/agents";

/** The draft lives as long as the agent is mounted; a saved charter equals the draft, so the form settles clean. Retired agents are read-only (the server rejects edits). */
export function CharterEditor({ agent }: { agent: Agent }) {
  const t = useTranslations("agents.page");
  const patch = usePatchAgent(agent.companyId, agent.id);
  const [draft, setDraft] = useState(agent.charter);
  const dirty = draft !== agent.charter;
  const readOnly = agent.status === "retired";

  return (
    <Card>
      <CardHeader className="p-[21px] pb-0">
        <CardTitle className="text-[16px] leading-[22px]">{t("charter")}</CardTitle>
        <CardDescription className="text-[13px] leading-[19px]">{t("charterHint")}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3 p-[21px] pt-4">
        <Label htmlFor="charter" className="sr-only">
          {t("charter")}
        </Label>
        <Textarea id="charter" value={draft} onChange={(e) => setDraft(e.target.value)} placeholder={t("charterEmpty")} rows={14} className="font-mono text-[12px]" disabled={readOnly} />
        <div className="flex items-center justify-between gap-3">
          <span className="text-[12px] text-muted-foreground">{dirty ? t("unsaved") : ""}</span>
          <Button variant="gradient" disabled={!dirty || readOnly || patch.isPending} onClick={() => patch.mutate({ charter: draft }, { onSuccess: () => toast.success(t("saved")) })}>
            {patch.isPending ? t("saving") : t("save")}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
