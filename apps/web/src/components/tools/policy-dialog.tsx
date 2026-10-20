"use client";

import { useId, useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { TOOL_POLICY_TYPES, TOOL_RATE_WINDOW_KINDS, TOOL_RISK_LEVELS, type ToolConnection, type ToolPolicyCreate, type ToolPolicyType, type ToolRateWindowKind, type ToolRiskLevel } from "@hindsight-os/shared";
import { Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, Input, Label, Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@hindsight-os/ui";
import { useErrorToast } from "@/lib/api/errors";
import { useCreateToolPolicy } from "@/lib/api/tool-access";

const ANY = "any";

/**
 * Writing a rule: what it does, and what it matches. A new rule always goes last, so adding one can never change
 * what an existing rule already decides — the operator moves it up afterwards if they meant it to win.
 */
export function PolicyDialog({ companyId, connections, open, onOpenChange }: { companyId: string; connections: ToolConnection[]; open: boolean; onOpenChange: (open: boolean) => void }) {
  const t = useTranslations("tools");
  const base = useId();
  const toastError = useErrorToast();
  const create = useCreateToolPolicy(companyId);
  const [name, setName] = useState("");
  const [policyType, setPolicyType] = useState<ToolPolicyType>("block");
  const [riskLevel, setRiskLevel] = useState<ToolRiskLevel | typeof ANY>(ANY);
  const [connectionId, setConnectionId] = useState<string>(ANY);
  const [limit, setLimit] = useState("5");
  const [windowKind, setWindowKind] = useState<ToolRateWindowKind>("minute");

  const rateLimit = policyType === "rate_limit";
  const parsedLimit = Number.parseInt(limit, 10);
  const valid = name.trim().length > 1 && (!rateLimit || (Number.isFinite(parsedLimit) && parsedLimit > 0));

  const submit = () => {
    const body: ToolPolicyCreate = {
      name: name.trim(),
      description: "",
      policyType,
      // The default rank, which the service turns into "last": a rank the operator types is a number they have to
      // invent, and the two move buttons on the row are how an order is changed.
      priority: 100,
      enabled: true,
      selector: { ...(riskLevel === ANY ? {} : { riskLevel }), ...(connectionId === ANY ? {} : { connectionId }) },
      config: rateLimit ? { limit: parsedLimit, windowKind, scope: "agent" } : {},
    };
    create.mutate(body, {
      onSuccess: () => {
        toast.success(t("rules.saved", { name: body.name }));
        onOpenChange(false);
      },
      onError: (err) => toastError(err),
    });
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-[460px]">
        <DialogHeader>
          <DialogTitle>{t("newRule.heading")}</DialogTitle>
          <DialogDescription>{t("newRule.description")}</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${base}-name`}>{t("newRule.name")}</Label>
            <Input id={`${base}-name`} value={name} placeholder={t("newRule.namePlaceholder")} onChange={(event) => setName(event.target.value)} />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${base}-type`}>{t("newRule.does")}</Label>
            {/* `trust_rule` is not offered: a remembered permission is made by saying yes once, never written here. */}
            <Select value={policyType} onValueChange={(value) => setPolicyType(TOOL_POLICY_TYPES.find((option) => option === value) ?? "block")}>
              <SelectTrigger id={`${base}-type`} aria-label={t("newRule.does")}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {TOOL_POLICY_TYPES.filter((option) => option !== "trust_rule").map((option) => (
                  <SelectItem key={option} value={option}>
                    {t(`newRule.type.${option}`)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${base}-risk`}>{t("newRule.risk")}</Label>
            <Select value={riskLevel} onValueChange={(value) => setRiskLevel(TOOL_RISK_LEVELS.find((option) => option === value) ?? ANY)}>
              <SelectTrigger id={`${base}-risk`} aria-label={t("newRule.risk")}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ANY}>{t("newRule.anything")}</SelectItem>
                {TOOL_RISK_LEVELS.map((option) => (
                  <SelectItem key={option} value={option}>
                    {t(`riskVerb.${option}`)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${base}-connection`}>{t("newRule.connection")}</Label>
            <Select value={connectionId} onValueChange={setConnectionId}>
              <SelectTrigger id={`${base}-connection`} aria-label={t("newRule.connection")}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ANY}>{t("newRule.anything")}</SelectItem>
                {connections.map((connection) => (
                  <SelectItem key={connection.id} value={connection.id}>
                    {connection.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {rateLimit ? (
            <div className="flex flex-wrap items-end gap-3">
              <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                <Label htmlFor={`${base}-limit`}>{t("newRule.limit")}</Label>
                <Input id={`${base}-limit`} inputMode="numeric" value={limit} onChange={(event) => setLimit(event.target.value)} />
              </div>
              <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                <Label htmlFor={`${base}-window`}>{t("newRule.perWindow")}</Label>
                <Select value={windowKind} onValueChange={(value) => setWindowKind(TOOL_RATE_WINDOW_KINDS.find((option) => option === value) ?? "minute")}>
                  <SelectTrigger id={`${base}-window`} aria-label={t("newRule.perWindow")}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {TOOL_RATE_WINDOW_KINDS.map((option) => (
                      <SelectItem key={option} value={option}>
                        {t(`window.${option}`)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
          ) : null}
        </div>
        <DialogFooter>
          <Button variant="outline" size="sm" onClick={() => onOpenChange(false)}>
            {t("newRule.cancel")}
          </Button>
          <Button variant="default" size="sm" disabled={!valid || create.isPending} onClick={submit}>
            {create.isPending ? t("newRule.submitting") : t("newRule.submit")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
