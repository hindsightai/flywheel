"use client";

import { useId, useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { TOOL_RATE_WINDOW_KINDS, TOOL_RISK_LEVELS, type Agent, type ToolConnection, type ToolPolicyCreate, type ToolPolicyType, type ToolRateWindowKind, type ToolRiskLevel } from "@hindsight-os/shared";
import { Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, Input, Label, Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@hindsight-os/ui";
import { useErrorToast } from "@/lib/api/errors";
import { useCreateToolPolicy } from "@/lib/api/tool-access";

const ANY = "any";

/**
 * Task C3: the kinds of limit that the dialog writes. A trust rule is not one: the person makes a permission on the
 * Tools table. Allow needs an agent. Ask me first needs an agent or an effect. The tool's permission decides one tool.
 */
const LIMIT_TYPES = ["rate_limit", "block", "require_approval", "allow"] as const satisfies readonly ToolPolicyType[];
type LimitType = (typeof LIMIT_TYPES)[number];

/**
 * Writing a limit: what it does, and what it matches. A new limit always goes last, so adding one never changes what
 * an existing limit already decides. The person moves it up afterwards if they meant it to win.
 *
 * A limit that names only one app is that app's permission, and the server refuses it. So the dialog asks for an
 * agent or an effect for such a limit, and links the person to the permission instead. A rate limit can name only
 * an app.
 */
export function PolicyDialog({ companyId, connections, agents, open, onOpenChange }: { companyId: string; connections: ToolConnection[]; agents: Agent[]; open: boolean; onOpenChange: (open: boolean) => void }) {
  const t = useTranslations("tools");
  const base = useId();
  const toastError = useErrorToast();
  const create = useCreateToolPolicy(companyId);
  const [name, setName] = useState("");
  const [policyType, setPolicyType] = useState<LimitType>("rate_limit");
  const [agentId, setAgentId] = useState<string>(ANY);
  const [riskLevel, setRiskLevel] = useState<ToolRiskLevel | typeof ANY>(ANY);
  const [connectionId, setConnectionId] = useState<string>(ANY);
  const [limit, setLimit] = useState("5");
  const [windowKind, setWindowKind] = useState<ToolRateWindowKind>("minute");

  const rateLimit = policyType === "rate_limit";
  const parsedLimit = Number.parseInt(limit, 10);
  const namesAgentOrEffect = agentId !== ANY || riskLevel !== ANY;
  // An allow needs an agent: the server reads an allow only when it names one, so an allow by effect allows nothing.
  const needsAgent = policyType === "allow" && agentId === ANY;
  // Ask me first needs an agent or an effect. A block of one app with no agent or effect is the app's Off.
  const needsAgentOrEffect = !rateLimit && !needsAgent && !namesAgentOrEffect && (policyType !== "block" || connectionId !== ANY);
  const valid = name.trim().length > 1 && !needsAgent && !needsAgentOrEffect && (!rateLimit || (Number.isFinite(parsedLimit) && parsedLimit > 0));

  const submit = () => {
    const body: ToolPolicyCreate = {
      name: name.trim(),
      description: "",
      policyType,
      // The default rank, which the service turns into "last". A rank that the person types is a number they must
      // invent. The two move buttons on the row change the order.
      priority: 100,
      enabled: true,
      selector: { ...(agentId === ANY ? {} : { agentId }), ...(riskLevel === ANY ? {} : { riskLevel }), ...(connectionId === ANY ? {} : { connectionId }) },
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
            <Select value={policyType} onValueChange={(value) => setPolicyType(LIMIT_TYPES.find((option) => option === value) ?? "rate_limit")}>
              <SelectTrigger id={`${base}-type`} aria-label={t("newRule.does")}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {LIMIT_TYPES.map((option) => (
                  <SelectItem key={option} value={option}>
                    {t(`newRule.type.${option}`)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${base}-agent`}>{t("newRule.agent")}</Label>
            <Select value={agentId} onValueChange={setAgentId}>
              <SelectTrigger id={`${base}-agent`} aria-label={t("newRule.agent")}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ANY}>{t("newRule.anyAgent")}</SelectItem>
                {agents
                  .filter((agent) => agent.status !== "retired")
                  .map((agent) => (
                    <SelectItem key={agent.id} value={agent.id}>
                      {agent.name}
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
          {needsAgent || needsAgentOrEffect ? (
            <p className="text-[12px] leading-[17px] text-muted-foreground" data-testid="limit-needs-agent-or-effect">
              {t(needsAgent ? "newRule.needsAgent" : "newRule.needsAgentOrEffect")}
            </p>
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
