"use client";

import { useState, type FormEvent } from "react";
import { Mail } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { MEMBER_ROLES, type MemberRole } from "@hindsight-os/shared";
import { Badge, Button, Card, CardContent, Input, Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@hindsight-os/ui";
import { useCreateInvite, useInvites, useRevokeInvite } from "@/lib/api/auth";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { Field } from "@/components/field";
import { TableSkeleton } from "@/components/page-skeleton";

/**
 * Invitations, and the one place a link is ever shown.
 *
 * The token comes back once, on create, and is never in a listing. So the link is held in component state and
 * shown until the operator navigates away — not stored, not refetchable, and labelled as the only time they
 * will see it. Anything else would mean either keeping it readable on the server or pretending a listing could
 * resend it.
 */
export function InvitesPanel({ companyId }: { companyId: string }) {
  const t = useTranslations("access.invites");
  const invites = useInvites(companyId);
  const create = useCreateInvite(companyId);
  const revoke = useRevokeInvite(companyId);
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<MemberRole>("member");
  const [link, setLink] = useState<string | null>(null);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (create.isPending) return;
    create.mutate(
      { ...(email.trim() ? { email: email.trim() } : {}), role, type: "company_join", expiresInDays: 7 },
      {
        onSuccess: (created) => {
          setLink(created.url);
          setEmail("");
          toast.success(t("created"));
        },
      },
    );
  };

  return (
    <section className="flex flex-col gap-3">
      <div className="flex flex-col gap-1">
        <h2 className="text-[11px] font-semibold uppercase tracking-[1.045px] text-muted-foreground">{t("heading")}</h2>
        <p className="text-[13px] leading-[19px] text-muted-foreground">{t("subtitle")}</p>
      </div>
      <Card>
        <CardContent className="p-[21px]">
          <form onSubmit={submit} className="flex items-end gap-3" noValidate>
            <div className="flex-1">
              <Field id="invite-email" label={t("email")} hint={t("emailHint")}>
                <Input id="invite-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder={t("emailPlaceholder")} />
              </Field>
            </div>
            <Select value={role} onValueChange={(value) => setRole(value as MemberRole)}>
              <SelectTrigger className="w-[140px]" aria-label={t("roleLabel")}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {MEMBER_ROLES.map((value) => (
                  <SelectItem key={value} value={value}>
                    {t(`role.${value}`)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button type="submit" variant="gradient" disabled={create.isPending}>
              {create.isPending ? t("creating") : t("create")}
            </Button>
          </form>
          {link ? (
            <div className="mt-4 flex flex-col gap-1 rounded-[12px] border border-border bg-muted/40 p-3">
              <p className="text-[12px] font-medium text-foreground">{t("linkOnce")}</p>
              <code className="break-all font-mono text-[12px] text-muted-foreground">{link}</code>
            </div>
          ) : null}
        </CardContent>
      </Card>
      {invites.isPending ? (
        <TableSkeleton rows={2} />
      ) : invites.error ? (
        <ErrorState error={invites.error} onRetry={() => void invites.refetch()} />
      ) : invites.data.items.length === 0 ? (
        <EmptyState icon={Mail} title={t("empty")} description={t("emptyHint")} />
      ) : (
        <Card>
          <CardContent className="flex flex-col divide-y divide-border/40 p-0">
            {invites.data.items.map((invite) => {
              const used = invite.acceptedAt !== null;
              const withdrawn = invite.revokedAt !== null;
              const expired = !used && !withdrawn && new Date(invite.expiresAt).getTime() <= Date.now();
              return (
                <div key={invite.id} className="flex items-center gap-3 px-[21px] py-3">
                  <span className="min-w-0 flex-1 truncate text-[13px] text-foreground">{invite.email ?? t("anyone")}</span>
                  <Badge variant="neutral">{t(`role.${invite.role}`)}</Badge>
                  <Badge variant={used ? "success" : withdrawn || expired ? "neutral" : "info"}>
                    {used ? t("used") : withdrawn ? t("withdrawn") : expired ? t("expired") : t("outstanding")}
                  </Badge>
                  {!used && !withdrawn && !expired ? (
                    <Button variant="ghost" size="sm" disabled={revoke.isPending} onClick={() => revoke.mutate(invite.id, { onSuccess: () => toast.success(t("revoked")) })}>
                      {t("revoke")}
                    </Button>
                  ) : null}
                </div>
              );
            })}
          </CardContent>
        </Card>
      )}
    </section>
  );
}
