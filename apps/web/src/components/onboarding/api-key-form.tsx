"use client";

import { useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Button, Input } from "@hindsight-os/ui";
import { usePutSecret } from "@/lib/api/secrets";
import { Field, fieldControlProps } from "@/components/field";

/** The path for a machine where the coding agent is installed but not signed in, and for CI. The value is stored encrypted and never read back. */
export function ApiKeyForm({ companyId, envKey, harnessMissing, onSaved }: { companyId: string; envKey: string; harnessMissing: boolean; onSaved: () => void }) {
  const t = useTranslations("onboarding.connect");
  const put = usePutSecret(companyId);
  const [value, setValue] = useState("");

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!value.trim() || put.isPending) return;
    put.mutate(
      { key: envKey, value: value.trim() },
      {
        onSuccess: () => {
          setValue("");
          toast.success(t("apiKeySaved"));
          onSaved();
        },
      },
    );
  };

  return (
    <form onSubmit={submit} className="flex flex-col gap-3">
      {harnessMissing ? <p className="text-[13px] leading-[19px] text-muted-foreground">{t("apiKeyNeedsHarness")}</p> : null}
      <Field id="harness-api-key" label={t("apiKey")} hint={t("apiKeyHint")}>
        <Input id="harness-api-key" type="password" value={value} onChange={(e) => setValue(e.target.value)} autoComplete="off" spellCheck={false} {...fieldControlProps("harness-api-key", { hint: t("apiKeyHint") })} />
      </Field>
      <div>
        <Button type="submit" variant="outline" disabled={!value.trim() || put.isPending}>
          {put.isPending ? t("savingApiKey") : t("saveApiKey")}
        </Button>
      </div>
    </form>
  );
}
