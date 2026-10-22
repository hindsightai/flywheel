"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { DECISION_URGENCIES, type DecisionQueue, type DecisionUrgency } from "@hindsight-os/shared";
import { Badge, Button, Card, CardContent, Input, Label, Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { useCreateDecisionQueue, useDecisionQueues, useDeleteDecisionQueue, useReseedDecisionQueue } from "@/lib/api/decisions";
import { Disclosure } from "@/components/disclosure";

type RaisedBy = "agent" | "user";
const ANY = "any";

/**
 * The named places decisions go.
 *
 * A queue is addressed by its key because that key is in the URL and in the chip on every card that arrived
 * through it. The rule is two fields and no expression language: urgency, and who raised it. A rule nobody
 * can read is a rule nobody trusts, and a queue filled by hand is a legitimate way to use one.
 */
export function DecisionQueuesPanel({ companyId, slug }: { companyId: string; slug: string }) {
  const t = useTranslations("decisions");
  const queues = useDecisionQueues(companyId);
  const create = useCreateDecisionQueue(companyId);
  const reseed = useReseedDecisionQueue(companyId);
  const remove = useDeleteDecisionQueue(companyId);

  const [key, setKey] = useState("");
  const [name, setName] = useState("");
  const [urgency, setUrgency] = useState<DecisionUrgency | typeof ANY>(ANY);
  const [raisedBy, setRaisedBy] = useState<RaisedBy | typeof ANY>(ANY);

  const submit = () => {
    if (!key.trim() || !name.trim() || create.isPending) return;
    const rule = urgency === ANY && raisedBy === ANY ? null : { urgency: urgency === ANY ? null : urgency, raisedByKind: raisedBy === ANY ? null : raisedBy };
    create.mutate(
      { key: key.trim(), name: name.trim(), description: "", seedRule: rule },
      {
        onSuccess: () => {
          setKey("");
          setName("");
          setUrgency(ANY);
          setRaisedBy(ANY);
          toast.success(t("queues.created"));
        },
      },
    );
  };

  return (
    <Card>
      <CardContent className="flex flex-col gap-4 p-[21px]">
        <h2 className="text-[15px] font-medium text-foreground">{t("queues.title")}</h2>
        {queues.data && queues.data.items.length === 0 ? <p className="text-[13px] text-muted-foreground">{t("queues.empty")}</p> : null}
        <ul className="flex flex-col gap-2">
          {(queues.data?.items ?? []).map((queue) => (
            <QueueRow key={queue.key} queue={queue} slug={slug} onReseed={() => reseed.mutate(queue.key, { onSuccess: () => toast.success(t("queues.reseeded")) })} onRemove={() => remove.mutate(queue.key, { onSuccess: () => toast.success(t("queues.removed")) })} />
          ))}
        </ul>

        <Disclosure label={t("queues.create")}>
          <div className="flex flex-wrap items-end gap-3">
            <div className="flex min-w-[160px] flex-col gap-1.5">
              <Label htmlFor="queue-key">{t("queues.key")}</Label>
              <Input id="queue-key" value={key} onChange={(event) => setKey(event.target.value)} placeholder="release-readiness" maxLength={60} />
            </div>
            <div className="flex min-w-[160px] flex-1 flex-col gap-1.5">
              <Label htmlFor="queue-name">{t("queues.name")}</Label>
              <Input id="queue-name" value={name} onChange={(event) => setName(event.target.value)} maxLength={80} />
            </div>
            <div className="flex min-w-[150px] flex-col gap-1.5">
              <Label htmlFor="queue-urgency">{t("queues.ruleUrgency")}</Label>
              <Select value={urgency} onValueChange={(value) => setUrgency(value as DecisionUrgency | typeof ANY)}>
                <SelectTrigger id="queue-urgency" aria-label={t("queues.ruleUrgency")}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={ANY}>{t("queues.ruleAny")}</SelectItem>
                  {DECISION_URGENCIES.map((value) => (
                    <SelectItem key={value} value={value}>
                      {t(`urgencyLabel.${value}`)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="flex min-w-[150px] flex-col gap-1.5">
              <Label htmlFor="queue-raised-by">{t("queues.ruleRaisedBy")}</Label>
              <Select value={raisedBy} onValueChange={(value) => setRaisedBy(value as RaisedBy | typeof ANY)}>
                <SelectTrigger id="queue-raised-by" aria-label={t("queues.ruleRaisedBy")}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={ANY}>{t("queues.ruleAny")}</SelectItem>
                  <SelectItem value="agent">{t("queues.raisedByAgent")}</SelectItem>
                  <SelectItem value="user">{t("queues.raisedByUser")}</SelectItem>
                </SelectContent>
              </Select>
            </div>
            {/* Named differently from the fold above it, so "new queue" opens and "create queue" does it. */}
            <Button variant="default" disabled={!key.trim() || !name.trim() || create.isPending} onClick={submit}>
              {t("queues.createSubmit")}
            </Button>
          </div>
        </Disclosure>
      </CardContent>
    </Card>
  );
}

function QueueRow({ queue, slug, onReseed, onRemove }: { queue: DecisionQueue; slug: string; onReseed: () => void; onRemove: () => void }) {
  const t = useTranslations("decisions");
  return (
    <li className="flex flex-wrap items-center gap-3 border-b border-border/40 pb-2 last:border-b-0">
      <Link href={`/c/${slug}/decisions/queues/${queue.key}`} className="text-[13px] font-medium text-foreground hover:underline">
        {queue.name}
      </Link>
      <span className="font-mono text-[11px] text-muted-foreground">{queue.key}</span>
      <Badge variant="neutral">{t("queues.openCount", { count: queue.openCount })}</Badge>
      {queue.seedRule === null ? <span className="text-[12px] text-muted-foreground">{t("queues.ruleByHand")}</span> : null}
      <div className="flex-1" />
      <Button variant="outline" size="sm" onClick={onReseed}>
        {t("queues.reseed")}
      </Button>
      <Button variant="outline" size="sm" onClick={onRemove}>
        {t("queues.remove")}
      </Button>
    </li>
  );
}
