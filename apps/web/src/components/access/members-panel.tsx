"use client";

import { useState } from "react";
import { Users } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { CAPABILITIES, MEMBER_ROLES, ROLE_CAPABILITIES, type Capability, type Member, type MemberRole } from "@hindsight-os/shared";
import { Badge, Button, Card, CardContent, Checkbox, Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@hindsight-os/ui";
import { useMembers, useRemoveMember, useSetMemberGrants, useSetMemberRole } from "@/lib/api/auth";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { TableSkeleton } from "@/components/page-skeleton";

/**
 * Who is in the company, what each may do, and the two controls that change it.
 *
 * The grant list is shown as the capabilities a role does *not* already carry — a checkbox beside something the
 * role already has would be a control that does nothing, and unchecking it would imply a denial this system
 * deliberately does not have.
 */
export function MembersPanel({ companyId }: { companyId: string }) {
  const t = useTranslations("access.members");
  const members = useMembers(companyId);
  const setRole = useSetMemberRole(companyId);
  const remove = useRemoveMember(companyId);

  if (members.isPending) return <TableSkeleton rows={3} />;
  if (members.error) return <ErrorState error={members.error} onRetry={() => void members.refetch()} />;
  if (members.data.items.length === 0) return <EmptyState icon={Users} title={t("empty")} description={t("emptyHint")} />;

  return (
    <section className="flex flex-col gap-3">
      <div className="flex flex-col gap-1">
        <h2 className="text-[11px] font-semibold uppercase tracking-[1.045px] text-muted-foreground">{t("heading")}</h2>
        <p className="text-[13px] leading-[19px] text-muted-foreground">{t("subtitle")}</p>
      </div>
      <Card>
        <CardContent className="flex flex-col divide-y divide-border/40 p-0">
          {members.data.items.map((member) => (
            <MemberRow
              key={member.userId}
              companyId={companyId}
              member={member}
              onRole={(role) => setRole.mutate({ userId: member.userId, role }, { onSuccess: () => toast.success(t("roleChanged", { name: member.displayName })) })}
              onRemove={() => remove.mutate(member.userId, { onSuccess: () => toast.success(t("removed", { name: member.displayName })) })}
              busy={setRole.isPending || remove.isPending}
            />
          ))}
        </CardContent>
      </Card>
    </section>
  );
}

function MemberRow({ companyId, member, onRole, onRemove, busy }: { companyId: string; member: Member; onRole: (role: MemberRole) => void; onRemove: () => void; busy: boolean }) {
  const t = useTranslations("access.members");
  const [open, setOpen] = useState(false);
  const setGrants = useSetMemberGrants(companyId);
  const fromRole = new Set<string>(ROLE_CAPABILITIES[member.role]);
  const grantable = CAPABILITIES.filter((capability) => !fromRole.has(capability));
  const granted = new Set(member.grants);

  const toggle = (capability: Capability, on: boolean) => {
    const next = new Set(granted);
    if (on) next.add(capability);
    else next.delete(capability);
    setGrants.mutate({ userId: member.userId, grants: [...next] as Capability[] });
  };

  return (
    <div className="flex flex-col gap-3 px-[21px] py-3">
      <div className="flex items-center gap-3">
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-[13px] font-medium text-foreground">{member.displayName}</span>
          <span className="truncate text-[12px] text-muted-foreground">{member.email ?? t("noEmail")}</span>
        </span>
        {member.grants.length > 0 ? <Badge variant="info">{t("extraGrants", { count: member.grants.length })}</Badge> : null}
        <Select value={member.role} onValueChange={(value) => onRole(value as MemberRole)} disabled={busy}>
          <SelectTrigger className="w-[140px]" aria-label={t("roleFor", { name: member.displayName })}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {MEMBER_ROLES.map((role) => (
              <SelectItem key={role} value={role}>
                {t(`role.${role}`)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Button variant="ghost" size="sm" onClick={() => setOpen((value) => !value)} aria-expanded={open}>
          {t("grants")}
        </Button>
        <Button variant="ghost" size="sm" onClick={onRemove} disabled={busy}>
          {t("remove")}
        </Button>
      </div>
      {open ? (
        <ul className="grid grid-cols-2 gap-x-6 gap-y-1 pl-1">
          {grantable.map((capability) => (
            <li key={capability} className="flex items-center gap-2">
              <Checkbox
                id={`${member.userId}-${capability}`}
                checked={granted.has(capability)}
                onCheckedChange={(value) => toggle(capability, value === true)}
                disabled={setGrants.isPending}
              />
              <label htmlFor={`${member.userId}-${capability}`} className="font-mono text-[12px] text-muted-foreground">
                {capability}
              </label>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
