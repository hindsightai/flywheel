"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import type { BrowserView } from "@hindsight-os/shared";
import { Button, Checkbox, Input, Label, RadioGroup, RadioGroupItem } from "@hindsight-os/ui";
import { useBrowserProfiles, useBrowserSettings, useSaveBrowserSettings } from "@/lib/api/browsers";
import { BrowserIdentitiesSection } from "@/components/connectors/browser-identities-section";
import { ErrorState } from "@/components/error-state";

export const BROWSER_USE_URL_PREFIX = "https://api.browser-use.com";
export const LOCAL_BROWSER_URL = "hindsight://browser";
/** Which kind of browser connection this is, or null for an ordinary one. Mirrors the server's own reading of the address. */
export function browserProviderOf(connection: { config: Record<string, unknown> }): "browser_use_cloud" | "self_hosted" | null {
  const url = String(connection.config.url ?? "");
  if (url.startsWith(BROWSER_USE_URL_PREFIX)) return "browser_use_cloud";
  if (url === LOCAL_BROWSER_URL) return "self_hosted";
  return null;
}
export const isBrowserConnection = (connection: { config: Record<string, unknown> }) => browserProviderOf(connection) !== null;

/**
 * What a hosted-browser connection adds to the detail page: which saved profiles (persisting logins) an agent
 * may open, and the most one run may cost. The profiles are read from the provider with the connection's own
 * key; only their names are shown, never what is in them.
 */
export function BrowserSettingsSection({ companyId, connectionId, provider }: { companyId: string; connectionId: string; provider: "browser_use_cloud" | "self_hosted" }) {
  const t = useTranslations("browsers.settings");
  const settings = useBrowserSettings(companyId, connectionId);
  const profiles = useBrowserProfiles(companyId, connectionId, provider === "browser_use_cloud");
  const save = useSaveBrowserSettings(companyId, connectionId);
  const [allowed, setAllowed] = useState<string[]>([]);
  const [maxCost, setMaxCost] = useState("");
  const [view, setView] = useState<BrowserView>("page");

  useEffect(() => {
    if (!settings.data) return;
    setAllowed(settings.data.allowedProfileIds);
    setMaxCost(settings.data.maxCostUsd === null ? "" : String(settings.data.maxCostUsd));
    setView(settings.data.view);
  }, [settings.data]);

  if (settings.isPending) return null;
  if (settings.error) return <ErrorState error={settings.error} onRetry={() => void settings.refetch()} />;
  const known = profiles.data?.items ?? [];
  // A profile the settings name that the provider no longer lists stays checked, so saving does not drop it silently.
  const rows = [...known, ...allowed.filter((id) => !known.some((p) => p.id === id)).map((id) => ({ id, name: null }))];

  return (
    <section className="flex flex-col gap-3" data-testid="browser-settings">
      <div>
        <h2 className="text-[11px] font-semibold uppercase tracking-[1.045px] text-muted-foreground">{t("heading")}</h2>
        <p className="text-[12px] text-muted-foreground">{provider === "self_hosted" ? t("subtitleLocal") : t("subtitle")}</p>
      </div>
      {provider === "self_hosted" ? (
        <BrowserIdentitiesSection companyId={companyId} connectionId={connectionId} allowed={allowed} onAllowedChange={setAllowed} />
      ) : (
        <fieldset className="flex flex-col gap-2">
          <legend className="text-[13px] font-medium">{t("profiles")}</legend>
          {profiles.isPending ? (
            <p className="text-[12px] text-muted-foreground">{t("profilesLoading")}</p>
          ) : profiles.error ? (
            <p className="text-[12px] text-danger-text">{t("profilesUnavailable")}</p>
          ) : rows.length === 0 ? (
            <p className="text-[12px] text-muted-foreground">{t("profilesNone")}</p>
          ) : (
            <ul className="flex flex-col gap-1">
              {rows.map((profile) => (
                <li key={profile.id} className="flex items-center gap-2 text-[13px]">
                  <Checkbox id={`profile-${profile.id}`} checked={allowed.includes(profile.id)} onCheckedChange={(next) => setAllowed((prev) => (next === true ? [...prev, profile.id] : prev.filter((id) => id !== profile.id)))} />
                  <Label htmlFor={`profile-${profile.id}`}>{profile.name ?? t("unnamedProfile", { id: profile.id })}</Label>
                </li>
              ))}
            </ul>
          )}
        </fieldset>
      )}
      {provider === "self_hosted" ? (
        // The page view or the whole window (D8): only a browser this instance runs has a second view, and only
        // when it runs in the full image, which the tab says when it is what it got.
        <div className="flex flex-col gap-2">
          <h3 className="text-[13px] font-medium">{t("view")}</h3>
          <RadioGroup value={view} onValueChange={(next) => setView(next === "full" ? "full" : "page")} aria-label={t("view")}>
            {(["page", "full"] as const).map((option) => (
              <div key={option} className="flex items-center gap-2">
                <RadioGroupItem id={`browser-view-${option}`} value={option} />
                <Label htmlFor={`browser-view-${option}`} className="text-[13px]">
                  {option === "page" ? t("viewPage") : t("viewFull")}
                </Label>
              </div>
            ))}
          </RadioGroup>
          <p className="text-[12px] leading-[17px] text-muted-foreground">{t("viewHint")}</p>
        </div>
      ) : (
      <div className="flex max-w-[280px] flex-col gap-1">
        <Label htmlFor="browser-max-cost">{t("maxCost")}</Label>
        <Input id="browser-max-cost" type="number" min="0.01" step="0.01" inputMode="decimal" value={maxCost} placeholder={t("maxCostNone")} onChange={(event) => setMaxCost(event.target.value)} />
        <p className="text-[12px] text-muted-foreground">{t("maxCostHint")}</p>
      </div>
      )}
      <div>
        <Button
          size="sm"
          disabled={save.isPending}
          onClick={() => {
            const parsed = maxCost.trim() === "" ? null : Number(maxCost);
            if (parsed !== null && !(Number.isFinite(parsed) && parsed > 0)) {
              toast.error(t("maxCostInvalid"));
              return;
            }
            save.mutate({ allowedProfileIds: allowed, maxCostUsd: parsed, view }, { onSuccess: () => toast.success(t("saved")) });
          }}
        >
          {t("save")}
        </Button>
      </div>
    </section>
  );
}
