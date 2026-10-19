"use client";

import { UserRoundMinus } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import type { Agent } from "@hindsight-os/shared";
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
  Button,
  buttonVariants,
} from "@hindsight-os/ui";
import { useRetireAgent } from "@/lib/api/agents";

/**
 * Destructive, so always behind an AlertDialog (DESIGN.md). Names where the direct reports go (spec §5 re-parenting);
 * `managerName` is undefined while the agents list is still loading, and the trigger stays disabled until it is known.
 */
export function RetireAgentButton({ agent, managerName }: { agent: Agent; managerName: string | null | undefined }) {
  const t = useTranslations("agents.page");
  const retire = useRetireAgent(agent.companyId, agent.id);
  const retired = agent.status === "retired";
  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>
        <Button variant="outline" disabled={retired || retire.isPending || managerName === undefined}>
          <UserRoundMinus />
          {t("retire")}
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t("retireHeading", { name: agent.name })}</AlertDialogTitle>
          <AlertDialogDescription>{t("retireDescription", { manager: managerName ?? t("retireNoManager") })}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{t("cancel")}</AlertDialogCancel>
          <AlertDialogAction
            className={buttonVariants({ variant: "destructive" })}
            onClick={() => retire.mutate(undefined, { onSuccess: (updated) => toast.success(t("retired", { name: updated.name })) })}
          >
            {t("confirmRetire")}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
