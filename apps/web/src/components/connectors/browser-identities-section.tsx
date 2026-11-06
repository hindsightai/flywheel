"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import type { BrowserIdentity } from "@hindsight-os/shared";
import { Badge, Button, Checkbox, Input, Label } from "@hindsight-os/ui";
import { useRouter } from "@/i18n/navigation";
import { useBrowserIdentities, useCheckBrowserIdentity, useCreateBrowserIdentity, useDeleteBrowserIdentity, useSignInBrowserIdentity } from "@/lib/api/browser-identities";
import { useCompany } from "@/components/company-context";
import { companyHref } from "@/components/nav-items";

const STATUS_TONE = { unknown: "neutral", signed_in: "success", needs_sign_in: "warning" } as const;

/**
 * The saved logins of a browser this instance runs: a YouTube channel, a LinkedIn page, an X account. Each is a
 * name, the sites it covers, and the last word on whether it still holds; its cookies live in the vault and are
 * never shown. A person signs one in through the live view on the company's sign-in task, and the agents the
 * allow-list names may open a browser as it.
 */
export function BrowserIdentitiesSection({ companyId, connectionId, allowed, onAllowedChange }: { companyId: string; connectionId: string; allowed: string[]; onAllowedChange: (next: string[]) => void }) {
  const t = useTranslations("browsers.identities");
  const company = useCompany();
  const router = useRouter();
  const identities = useBrowserIdentities(companyId, connectionId);
  const create = useCreateBrowserIdentity(companyId, connectionId);
  const remove = useDeleteBrowserIdentity(companyId, connectionId);
  const check = useCheckBrowserIdentity(companyId, connectionId);
  const signIn = useSignInBrowserIdentity(companyId, connectionId);
  const [name, setName] = useState("");
  const [site, setSite] = useState("");
  const [proxy, setProxy] = useState("");
  const [showProxy, setShowProxy] = useState(false);

  const goSignIn = (identity: BrowserIdentity) =>
    signIn.mutate(identity.id, {
      onSuccess: (where) => {
        toast.success(t("signInOpened", { name: identity.name }));
        router.push(`${companyHref(company.slug, `tasks/${where.taskIdentifier}`)}?tab=browser`);
      },
    });
  const siteOk = /^https?:\/\/[A-Za-z0-9.-]+(?::\d{1,5})?\/?$/.test(site.trim());
  const proxyOk = proxy.trim() === "" || /^(https?|socks5):\/\/\S+$/.test(proxy.trim());

  return (
    <div className="flex flex-col gap-3" data-testid="browser-identities">
      <div>
        <h3 className="text-[13px] font-medium">{t("heading")}</h3>
        <p className="text-[12px] text-muted-foreground">{t("subtitle")}</p>
      </div>
      {identities.isPending ? (
        <p className="text-[12px] text-muted-foreground">{t("loading")}</p>
      ) : identities.error ? (
        <p className="text-[12px] text-danger-text">{t("unavailable")}</p>
      ) : identities.data.items.length === 0 ? (
        <p className="text-[12px] text-muted-foreground">{t("none")}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {identities.data.items.map((identity) => (
            <li key={identity.id} className="flex flex-col gap-1 rounded-[10px] border border-border/60 p-3" data-testid={`identity-${identity.id}`}>
              <div className="flex flex-wrap items-center gap-2 text-[13px]">
                <Checkbox id={`allow-${identity.id}`} checked={allowed.includes(identity.id)} onCheckedChange={(next) => onAllowedChange(next === true ? [...allowed, identity.id] : allowed.filter((id) => id !== identity.id))} />
                <Label htmlFor={`allow-${identity.id}`} className="font-medium">
                  {identity.name}
                </Label>
                <Badge variant={STATUS_TONE[identity.status]}>{t(`status.${identity.status}`)}</Badge>
                {identity.hasProxy ? <Badge variant="outline">{t("viaProxy")}</Badge> : null}
                <span className="text-muted-foreground">{identity.origins.map((o) => o.replace(/^https?:\/\//, "")).join(", ")}</span>
                <div className="flex-1" />
                <Button variant={identity.status === "needs_sign_in" ? "default" : "outline"} size="sm" disabled={signIn.isPending} onClick={() => goSignIn(identity)}>
                  {t("signIn")}
                </Button>
                <Button variant="outline" size="sm" disabled={check.isPending || !identity.hasState} onClick={() => check.mutate(identity.id, { onSuccess: (row) => toast.success(row.status === "signed_in" ? t("checkedOk", { name: row.name }) : t("checkedLapsed", { name: row.name })) })}>
                  {t("check")}
                </Button>
                <Button variant="ghost" size="sm" disabled={remove.isPending} onClick={() => remove.mutate(identity.id, { onSuccess: () => toast.success(t("removed", { name: identity.name })) })}>
                  {t("remove")}
                </Button>
              </div>
              <p className="text-[12px] text-muted-foreground">
                {identity.statusDetail ?? ""}
                {identity.lastCheckedAt ? ` · ${t("checkedAt", { when: new Date(identity.lastCheckedAt).toLocaleString() })}` : ""}
                {identity.lastSavedAt ? ` · ${t("savedAt", { when: new Date(identity.lastSavedAt).toLocaleString() })}` : ""}
              </p>
            </li>
          ))}
        </ul>
      )}
      <form
        className="flex flex-col gap-2 rounded-[10px] border border-dashed border-border/60 p-3"
        onSubmit={(event) => {
          event.preventDefault();
          if (!siteOk || !proxyOk || !name.trim()) return;
          create.mutate(
            { name: name.trim(), origins: [site.trim()], ...(proxy.trim() ? { proxyUrl: proxy.trim() } : {}) },
            {
              onSuccess: (identity) => {
                setName("");
                setSite("");
                setProxy("");
                toast.success(t("created", { name: identity.name }));
              },
            },
          );
        }}
      >
        <h4 className="text-[13px] font-medium">{t("newHeading")}</h4>
        <div className="flex flex-wrap items-end gap-2">
          <div className="flex min-w-[160px] flex-1 flex-col gap-1">
            <Label htmlFor="identity-name">{t("name")}</Label>
            <Input id="identity-name" value={name} placeholder={t("namePlaceholder")} onChange={(event) => setName(event.target.value)} />
          </div>
          <div className="flex min-w-[200px] flex-1 flex-col gap-1">
            <Label htmlFor="identity-site">{t("site")}</Label>
            <Input id="identity-site" value={site} placeholder="https://www.youtube.com" inputMode="url" onChange={(event) => setSite(event.target.value)} />
          </div>
          <Button type="submit" size="sm" disabled={create.isPending || !name.trim() || !siteOk || !proxyOk}>
            {t("add")}
          </Button>
        </div>
        {showProxy ? (
          <div className="flex max-w-[420px] flex-col gap-1">
            <Label htmlFor="identity-proxy">{t("proxy")}</Label>
            <Input id="identity-proxy" type="password" autoComplete="off" value={proxy} placeholder="http://user:pass@host:port" onChange={(event) => setProxy(event.target.value)} />
            <p className="text-[12px] text-muted-foreground">{t("proxyHint")}</p>
          </div>
        ) : (
          <button type="button" className="self-start text-[12px] text-primary underline-offset-4 hover:underline" onClick={() => setShowProxy(true)}>
            {t("addProxy")}
          </button>
        )}
        <p className="text-[12px] text-muted-foreground">{t("newHint")}</p>
      </form>
    </div>
  );
}
