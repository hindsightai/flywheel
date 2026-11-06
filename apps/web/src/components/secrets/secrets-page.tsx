"use client";

import { useState } from "react";
import { KeyRound } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@hindsight-os/ui";
import { useSecretProviders, useSecrets } from "@/lib/api/secrets-vault";
import { PageContainer, PageHeader } from "@/components/app-shell";
import { useCompany } from "@/components/company-context";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { TableSkeleton } from "@/components/page-skeleton";
import { SecretDialog } from "@/components/secrets/secret-dialog";
import { SecretRow } from "@/components/secrets/secret-row";

/**
 * The vault, as an operator sees it: which credentials this company has stored, how old each one is, and where
 * each is used. A value is entered once, in the dialog, and never appears again — not in this list, not in a
 * detail panel, not behind a reveal. The subtitle says so before the operator types anything, so the rule is
 * something they were told rather than something they discover.
 */
export function SecretsPage() {
  const company = useCompany();
  const t = useTranslations("secrets");
  const secrets = useSecrets(company.id);
  const providers = useSecretProviders(company.id);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [rotateKey, setRotateKey] = useState<string | null>(null);

  const openAdd = () => {
    setRotateKey(null);
    setDialogOpen(true);
  };
  const openRotate = (key: string) => {
    setRotateKey(key);
    setDialogOpen(true);
  };

  const header = (
    <PageHeader
      title={t("title")}
      description={t("subtitle")}
      actions={
        <Button variant="gradient" size="sm" onClick={openAdd}>
          {t("add")}
        </Button>
      }
    />
  );

  const unavailable = providers.data?.find((provider) => provider.isDefault && provider.health !== "healthy");

  return (
    <PageContainer>
      {header}
      {/* A store that cannot be reached is said once, at the top: every action below it would fail for one reason. */}
      {unavailable ? (
        <p role="alert" className="text-[13px] leading-[19px] text-danger-text">
          {t("providerUnavailable", { name: unavailable.displayName })}
        </p>
      ) : null}
      {secrets.isPending ? (
        <TableSkeleton rows={3} />
      ) : secrets.error ? (
        <ErrorState error={secrets.error} onRetry={() => void secrets.refetch()} />
      ) : secrets.data.length === 0 ? (
        <EmptyState icon={KeyRound} title={t("empty")} description={t("emptyHint")} />
      ) : (
        <ul className="flex flex-col gap-3">
          {secrets.data.map((secret) => (
            <SecretRow key={secret.key} companyId={company.id} secret={secret} onRotate={openRotate} />
          ))}
        </ul>
      )}
      <SecretDialog companyId={company.id} open={dialogOpen} onOpenChange={setDialogOpen} rotateKey={rotateKey} />
    </PageContainer>
  );
}
