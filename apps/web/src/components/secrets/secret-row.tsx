"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import type { CompanySecretDetail } from "@hindsight-os/shared";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
  Badge,
  Button,
  buttonVariants,
} from "@hindsight-os/ui";
import { isApiError } from "@/lib/api/client";
import { useApiErrorMessage } from "@/lib/api/errors";
import { useDeleteSecret } from "@/lib/api/secrets-vault";
import { formatDateTime } from "@/lib/format";
import { SecretBindings } from "@/components/secrets/secret-bindings";
import { SecretVersions } from "@/components/secrets/secret-versions";

/**
 * One stored credential, as much as can be said about it: the key a connection names, how many times it has been
 * replaced, eight hex characters of its fingerprint, and when it was last resolved. The value is not here and is
 * not one click away — the API has no shape that could return it.
 *
 * The row stacks at phone width: the key and its badges on one line, the three actions wrapping under them.
 */
export function SecretRow({ companyId, secret, onRotate }: { companyId: string; secret: CompanySecretDetail; onRotate: (key: string) => void }) {
  const t = useTranslations("secrets");
  const message = useApiErrorMessage();
  const remove = useDeleteSecret(companyId);
  const [expanded, setExpanded] = useState(false);

  // A 409 names what still resolves the key. That is the answer to "why can I not delete this?", so it stays on
  // the page rather than in a toast that disappears before the operator has read the name in it.
  const conflict = isApiError(remove.error, "conflict") ? t("inUse", { name: String(remove.error.details?.targetName ?? secret.key) }) : undefined;
  const failure = remove.error && !conflict ? message(remove.error) : undefined;

  return (
    <li className="flex flex-col gap-3 rounded-lg border border-border bg-card p-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex min-w-0 flex-col gap-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="truncate font-mono text-[13px] text-foreground">{secret.key}</span>
            <Badge variant="neutral">{t("version", { n: secret.latestVersion })}</Badge>
            <span title={t("fingerprint")} className="font-mono text-[12px] text-muted-foreground">{secret.fingerprint}</span>
          </div>
          <p className="text-[12px] leading-[17px] text-muted-foreground">{secret.lastUsedAt ? t("lastUsed", { when: formatDateTime(secret.lastUsedAt) }) : t("neverUsed")}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => setExpanded((open) => !open)} aria-expanded={expanded}>
            {expanded ? t("hideHistory") : t("history")}
          </Button>
          <Button variant="outline" size="sm" onClick={() => onRotate(secret.key)}>
            {t("rotate")}
          </Button>
          <AlertDialog>
            <AlertDialogTrigger asChild>
              <Button variant="outline" size="sm" disabled={remove.isPending}>
                {t("delete")}
              </Button>
            </AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>{t("deleteHeading", { key: secret.key })}</AlertDialogTitle>
                <AlertDialogDescription>{t("deleteDescription")}</AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>{t("cancel")}</AlertDialogCancel>
                <AlertDialogAction
                  className={buttonVariants({ variant: "destructive" })}
                  onClick={() => remove.mutate(secret.key, { onSuccess: () => toast.success(t("deleted", { key: secret.key })) })}
                >
                  {t("deleteSecret")}
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </div>
      </div>
      {(conflict ?? failure) ? (
        <p role="alert" className="text-[13px] leading-[19px] text-danger-text">
          {conflict ?? failure}
        </p>
      ) : null}
      {expanded ? (
        <div className="flex flex-col gap-4 border-t border-border pt-3">
          <SecretVersions companyId={companyId} secretKey={secret.key} />
          <SecretBindings companyId={companyId} secretKey={secret.key} />
        </div>
      ) : null}
    </li>
  );
}
