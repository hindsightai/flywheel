"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import type { BusinessFunction, ChatEndpoint, FunctionDelivery, SolutionDelivery } from "@hindsight-os/shared";
import { Button, Input, Label, SectionLabel, Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@hindsight-os/ui";
import { useChatEndpoints, useStartGithubInstall } from "@/lib/api/chat-channels";
import { useApiErrorMessage } from "@/lib/api/errors";
import { useDeliverToRepository, useFunctionDeliveries, useGithubRepositories } from "@/lib/api/repositories";
import { useSolution } from "@/lib/api/solutions";
import { useCompany } from "@/components/company-context";

const CODE_KIND = "code";
/** The slot of a function with no solution entry. */
const OWN_SLOT = "repository";

/** A sentence when GitHub has no protection rule on the default branch. The person can go on: the team still works. */
function NoProtection({ branch }: { branch: string }) {
  const t = useTranslations("repositoryDelivery");
  return (
    <div role="status" className="rounded-md border border-warning/40 bg-warning/5 p-3">
      <p className="text-[13px] font-medium text-warning-text">{t("noProtection", { branch })}</p>
      <p className="mt-0.5 text-[12.5px] text-muted-foreground">{t("noProtectionWhy")}</p>
    </div>
  );
}

/** With no App, this says why the team needs one, and starts its install. GitHub's own pages finish it in a new tab. */
function InstallApp({ companyId, leadAgentId, onStarted }: { companyId: string; leadAgentId: string | null; onStarted(): void }) {
  const t = useTranslations("repositoryDelivery");
  const message = useApiErrorMessage();
  const start = useStartGithubInstall(companyId);
  const [name, setName] = useState("");
  const [organization, setOrganization] = useState("");

  if (!leadAgentId) return <p className="text-[13px] text-muted-foreground">{t("noLead")}</p>;
  if (start.data) {
    return (
      <div className="flex flex-col gap-2">
        <p className="text-[13px] text-foreground">{t("appWaiting")}</p>
        <Button asChild size="sm" className="self-start">
          <a href={start.data.registrationUrl} target="_blank" rel="noopener noreferrer">
            {t("appOpenGithub")}
          </a>
        </Button>
      </div>
    );
  }
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        start.mutate({ agentId: leadAgentId, appName: name.trim(), ...(organization.trim() ? { organization: organization.trim() } : {}) }, { onSuccess: onStarted });
      }}
    >
      <p className="text-[13px] text-foreground">{t("appNeeded")}</p>
      <div className="flex max-w-md flex-col gap-1.5">
        <Label htmlFor="github-app-name">{t("appName")}</Label>
        <Input id="github-app-name" value={name} maxLength={34} onChange={(event) => setName(event.target.value)} />
        <p className="text-[12px] text-muted-foreground">{t("appNameHint")}</p>
      </div>
      <div className="flex max-w-md flex-col gap-1.5">
        <Label htmlFor="github-app-organization">{t("appOrganization")}</Label>
        <Input id="github-app-organization" value={organization} onChange={(event) => setOrganization(event.target.value)} />
        <p className="text-[12px] text-muted-foreground">{t("appOrganizationHint")}</p>
      </div>
      {start.error ? (
        <p role="alert" className="text-[13px] text-danger-text">
          {message(start.error)}
        </p>
      ) : null}
      <Button type="submit" size="sm" className="self-start" disabled={start.isPending || name.trim() === ""}>
        {t("appCreate")}
      </Button>
    </form>
  );
}

/** The list of what the App reaches. A pick runs on a live team, and it cannot move to another repository later, so the button says what it does. */
function PickRepository({ companyId, functionId, slot, label, endpoint }: { companyId: string; functionId: string; slot: string; label: string; endpoint: ChatEndpoint }) {
  const t = useTranslations("repositoryDelivery");
  const message = useApiErrorMessage();
  const repositories = useGithubRepositories(companyId, endpoint.id);
  const deliver = useDeliverToRepository(companyId, functionId, slot);
  const [chosen, setChosen] = useState("");

  if (repositories.isPending) return <p className="text-[13px] text-muted-foreground">{t("loading")}</p>;
  if (repositories.error) return <p className="text-[13px] text-warning-text">{t("unreachable")}</p>;
  const items = repositories.data.items;
  if (items.length === 0) return <p className="text-[13px] text-muted-foreground">{t("noRepositories")}</p>;
  const pick = () => {
    const [owner, name] = chosen.split("/");
    if (owner && name) deliver.mutate({ endpointId: endpoint.id, owner, name });
  };
  return (
    <div className="flex flex-col gap-3">
      <p className="text-[13px] text-foreground">{t("intro", { label })}</p>
      <div className="flex max-w-md flex-col gap-1.5">
        <Label htmlFor={`repository-${functionId}`}>{t("repository")}</Label>
        <Select value={chosen} onValueChange={setChosen}>
          <SelectTrigger id={`repository-${functionId}`}>
            <SelectValue placeholder={t("chooseRepository")} />
          </SelectTrigger>
          <SelectContent>
            {items.map((item) => (
              <SelectItem key={item.fullName} value={item.fullName}>
                {item.fullName}
                {item.private ? ` (${t("private")})` : ""}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      {/* An App with old permissions gets its sentence from the server, which names each permission to accept on GitHub. */}
      {deliver.error ? (
        <p role="alert" className="text-[13px] text-danger-text">
          {message(deliver.error)}
        </p>
      ) : null}
      <Button size="sm" className="self-start" disabled={chosen === "" || deliver.isPending} onClick={pick}>
        {deliver.isPending ? t("picking") : t("pick")}
      </Button>
    </div>
  );
}

function Delivery({ fn, delivery, slot, label, leadAgentId }: { fn: BusinessFunction; delivery: FunctionDelivery | null; slot: string; label: string; leadAgentId: string | null }) {
  const t = useTranslations("repositoryDelivery");
  const company = useCompany();
  const [installing, setInstalling] = useState(false);
  // GitHub's pages finish the install in a tab the person opened, so this page reads the channels until the App is active.
  const endpoints = useChatEndpoints(company.id, { poll: installing });
  const app = (endpoints.data ?? []).find((endpoint) => endpoint.provider === "github" && endpoint.status === "active") ?? null;

  if (delivery?.repository) {
    const { owner, name, defaultBranch } = delivery.repository;
    return (
      <div className="flex flex-col gap-2">
        <p className="text-[13px] text-foreground">{t("picked", { repository: `${owner}/${name}`, branch: defaultBranch })}</p>
        <p className="text-[12.5px] text-muted-foreground">{t("cannotChange")}</p>
        {delivery.repository.previewHost ? <p className="text-[12.5px] text-muted-foreground">{t("previewHost", { host: delivery.repository.previewHost })}</p> : null}
        {delivery.protected === false ? <NoProtection branch={defaultBranch} /> : null}
      </div>
    );
  }
  if (endpoints.isPending) return <p className="text-[13px] text-muted-foreground">{t("loading")}</p>;
  if (!app) return <InstallApp companyId={company.id} leadAgentId={fn.leadAgentId ?? leadAgentId} onStarted={() => setInstalling(true)} />;
  return <PickRepository companyId={company.id} functionId={fn.id} slot={slot} label={label} endpoint={app} />;
}

/** One function: each slot that takes a repository. A function with an entry that takes none draws nothing. */
function FunctionDeliveries({ fn, leadAgentId }: { fn: BusinessFunction; leadAgentId: string | null }) {
  const t = useTranslations("repositoryDelivery");
  const company = useCompany();
  const deliveries = useFunctionDeliveries(company.id, fn.id);
  const solution = useSolution(fn.solutionKey || null);
  if (deliveries.isPending || (fn.solutionKey && solution.isPending)) return null;
  const items = deliveries.data ?? [];
  const slots: SolutionDelivery[] = solution.data?.deliveries.filter((slot) => slot.kinds.includes(CODE_KIND)) ?? [];
  // A function with no entry has one slot of its own. An entry names its slots.
  const keys = fn.solutionKey ? slots.map((slot) => slot.key) : items.length > 0 ? items.map((item) => item.deliveryKey) : [OWN_SLOT];
  if (keys.length === 0) return null;
  return (
    <div className="flex flex-col gap-4 rounded-lg border border-border bg-card p-4" data-testid="team-delivery-function">
      <h3 className="text-[13px] font-semibold text-foreground">{fn.name}</h3>
      {keys.map((key) => (
        <Delivery key={key} fn={fn} slot={key} delivery={items.find((item) => item.deliveryKey === key) ?? null} label={slots.find((slot) => slot.key === key)?.label.toLowerCase() ?? t("fallbackLabel")} leadAgentId={leadAgentId} />
      ))}
    </div>
  );
}

/**
 * A person picks the repository a team delivers to, on the team's settings page. The lead can pick it too, with choose_repository. The pick hires the engineer and adds the
 * stages, so nothing else on a team is needed for coding work.
 */
export function TeamDelivery({ functions, leadAgentId }: { functions: readonly BusinessFunction[]; leadAgentId: string | null }) {
  const t = useTranslations("repositoryDelivery");
  if (functions.length === 0) return null;
  return (
    <section id="delivery" className="flex scroll-mt-4 flex-col gap-3" data-testid="team-delivery">
      <SectionLabel action={<span className="text-muted-foreground">{t("note")}</span>}>{t("title")}</SectionLabel>
      {functions.map((fn) => (
        <FunctionDeliveries key={fn.id} fn={fn} leadAgentId={leadAgentId} />
      ))}
    </section>
  );
}
