"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { SecretKey } from "@hindsight-os/shared";
import { Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, Input } from "@hindsight-os/ui";
import { fieldErrors } from "@/lib/api/client";
import { useErrorToast } from "@/lib/api/errors";
import { useRotateSecret, useStoreSecret } from "@/lib/api/secrets-vault";
import { Field, fieldControlProps } from "@/components/field";

/**
 * Two fields and one of them is write-only. The key is what the connection names; the value is typed once,
 * travels in one PUT body, and is cleared from React state the moment the request resolves — there is no reveal
 * because there is nothing to reveal: no endpoint in this product returns a stored value, to anyone.
 */
export function SecretDialog({ companyId, open, onOpenChange, rotateKey = null }: { companyId: string; open: boolean; onOpenChange: (open: boolean) => void; rotateKey?: string | null }) {
  const t = useTranslations("secrets.dialog");
  const ts = useTranslations("secrets");
  const toastError = useErrorToast();
  const store = useStoreSecret(companyId);
  const rotate = useRotateSecret(companyId);
  const mutation = rotateKey ? rotate : store;
  const [key, setKey] = useState("");
  const [value, setValue] = useState("");

  // A fresh dialog never shows the last one's typing, and nothing holds a value between openings.
  useEffect(() => {
    if (!open) {
      setKey("");
      setValue("");
      store.reset();
      rotate.reset();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const effectiveKey = rotateKey ?? key.trim().toUpperCase();
  const keyValid = SecretKey.safeParse(effectiveKey).success;
  const serverFields = fieldErrors(mutation.error);
  const keyError = serverFields.key ?? (effectiveKey.length > 0 && !keyValid ? t("keyInvalid") : undefined);
  const canSubmit = keyValid && value.length > 0 && !mutation.isPending;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!canSubmit) return;
    mutation.mutate(
      { key: effectiveKey, value },
      {
        onSuccess: () => {
          setValue("");
          toast.success(rotateKey ? t("rotated", { key: effectiveKey }) : t("saved", { key: effectiveKey }));
          onOpenChange(false);
        },
        onError: (err) => toastError(err),
      },
    );
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{rotateKey ? t("rotateHeading", { key: rotateKey }) : t("addHeading")}</DialogTitle>
          <DialogDescription>{rotateKey ? t("rotateDescription") : t("addDescription")}</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
          {rotateKey ? null : (
            <Field id="secret-key" label={ts("key")} hint={t("keyHint")} error={keyError}>
              <Input id="secret-key" value={key} onChange={(event) => setKey(event.target.value.toUpperCase())} autoFocus className="font-mono uppercase" maxLength={64} {...fieldControlProps("secret-key", { error: keyError, hint: t("keyHint") })} />
            </Field>
          )}
          <Field id="secret-value" label={ts("value")} error={serverFields.value}>
            <Input id="secret-value" type="password" value={value} onChange={(event) => setValue(event.target.value)} autoComplete="off" autoFocus={rotateKey !== null} {...fieldControlProps("secret-value", { error: serverFields.value })} />
          </Field>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              {t("cancel")}
            </Button>
            <Button type="submit" variant="gradient" disabled={!canSubmit}>
              {mutation.isPending ? t("saving") : t("save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
