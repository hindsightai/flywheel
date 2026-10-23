"use client";

import { useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { MAX_BROWSER_MAX_OPEN, MAX_BROWSER_PRICE_PER_MINUTE_CENTS, type Company } from "@hindsight-os/shared";
import { Button, Card, CardContent, CardHeader, CardTitle, Input } from "@hindsight-os/ui";
import { fieldErrors } from "@/lib/api/client";
import { usePatchCompany, usePutBrowserEgress } from "@/lib/api/companies";
import { Field, fieldControlProps } from "@/components/field";

const wholeNumber = (draft: string, max: number): number | null => {
  const value = Number(draft.trim());
  return draft.trim() !== "" && Number.isInteger(value) && value >= 0 && value <= max ? value : null;
};

/**
 * The company's self-hosted browsers (P4b D5–D7): the cap on how many are open at once and the price of a
 * minute, saved together through the company patch with the rest of the settings carried along, because the
 * settings JSON is one field on the row; and the egress proxy, which has a route of its own because its
 * address lives in the vault and is never read back — the company says only "Set" or "Not set", and the field
 * is a password field that starts empty every time. The page keys this on the settings, so a save resets the
 * drafts.
 */
export function BrowsersSection({ company }: { company: Company }) {
  const t = useTranslations("settings.browsers");
  const patch = usePatchCompany(company.id);
  const egress = usePutBrowserEgress(company.id);
  const current = company.settings.browsers;
  const [maxOpenDraft, setMaxOpenDraft] = useState(String(current.maxOpen));
  const [priceDraft, setPriceDraft] = useState(String(current.pricePerMinuteCents));
  const [proxyDraft, setProxyDraft] = useState("");
  const errors = fieldErrors(patch.error);
  const egressErrors = fieldErrors(egress.error);

  const maxOpen = wholeNumber(maxOpenDraft, MAX_BROWSER_MAX_OPEN);
  const price = wholeNumber(priceDraft, MAX_BROWSER_PRICE_PER_MINUTE_CENTS);
  const dirty = maxOpen !== null && price !== null && (maxOpen !== current.maxOpen || price !== current.pricePerMinuteCents);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!dirty || patch.isPending || maxOpen === null || price === null) return;
    patch.mutate({ settings: { ...company.settings, browsers: { ...current, maxOpen, pricePerMinuteCents: price } } }, { onSuccess: () => toast.success(t("saved")) });
  };
  const saveProxy = (event: FormEvent) => {
    event.preventDefault();
    if (proxyDraft.trim() === "" || egress.isPending) return;
    egress.mutate({ proxyUrl: proxyDraft.trim() }, { onSuccess: () => toast.success(t("egressSaved")) });
  };
  const clearProxy = () => {
    if (egress.isPending) return;
    egress.mutate({ proxyUrl: null }, { onSuccess: () => toast.success(t("egressCleared")) });
  };

  return (
    <Card>
      <CardHeader className="p-[21px] pb-0">
        <CardTitle className="text-[16px] leading-[22px]">{t("heading")}</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-6 p-[21px] pt-4">
        <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
          <Field id="settings-browsers-max-open" label={t("maxOpen")} hint={t("maxOpenHint")} error={errors["settings.browsers.maxOpen"]}>
            <Input
              id="settings-browsers-max-open"
              type="number"
              inputMode="numeric"
              min={0}
              max={MAX_BROWSER_MAX_OPEN}
              step={1}
              value={maxOpenDraft}
              onChange={(e) => setMaxOpenDraft(e.target.value)}
              className="max-w-[120px] tabular-nums"
              {...fieldControlProps("settings-browsers-max-open", { error: errors["settings.browsers.maxOpen"], hint: t("maxOpenHint") })}
            />
          </Field>
          <Field id="settings-browsers-price" label={t("price")} hint={t("priceHint")} error={errors["settings.browsers.pricePerMinuteCents"]}>
            <Input
              id="settings-browsers-price"
              type="number"
              inputMode="numeric"
              min={0}
              max={MAX_BROWSER_PRICE_PER_MINUTE_CENTS}
              step={1}
              value={priceDraft}
              onChange={(e) => setPriceDraft(e.target.value)}
              className="max-w-[120px] tabular-nums"
              {...fieldControlProps("settings-browsers-price", { error: errors["settings.browsers.pricePerMinuteCents"], hint: t("priceHint") })}
            />
          </Field>
          <div className="flex justify-end">
            <Button type="submit" variant="gradient" disabled={!dirty || patch.isPending}>
              {patch.isPending ? t("saving") : t("save")}
            </Button>
          </div>
        </form>
        <form onSubmit={saveProxy} className="flex flex-col gap-4" noValidate>
          <Field id="settings-browsers-egress" label={t("egress")} hint={t("egressHint")} error={egressErrors.proxyUrl}>
            <div className="flex flex-wrap items-center gap-3">
              <Input
                id="settings-browsers-egress"
                type="password"
                autoComplete="off"
                placeholder="http://user:pass@host:port"
                value={proxyDraft}
                onChange={(e) => setProxyDraft(e.target.value)}
                className="max-w-[420px]"
                {...fieldControlProps("settings-browsers-egress", { error: egressErrors.proxyUrl, hint: t("egressHint") })}
              />
              {/* What the company says about the address, which is all it ever says: the value is in the vault. */}
              <span className="text-[13px] text-muted-foreground" data-testid="settings-browsers-egress-state">
                {current.egress.kind === "proxy" ? t("egressSet") : t("egressNotSet")}
              </span>
            </div>
          </Field>
          <div className="flex justify-end gap-2">
            {current.egress.kind === "proxy" ? (
              <Button type="button" variant="outline" disabled={egress.isPending} onClick={clearProxy}>
                {t("egressClear")}
              </Button>
            ) : null}
            <Button type="submit" variant="gradient" disabled={proxyDraft.trim() === "" || egress.isPending}>
              {egress.isPending ? t("saving") : t("egressSave")}
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
