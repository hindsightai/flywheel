"use client";

import { useState } from "react";
import { Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import type { Company } from "@hindsight-os/shared";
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
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Checkbox,
  Label,
} from "@hindsight-os/ui";
import { useRouter } from "@/i18n/navigation";
import { useDeleteCompany } from "@/lib/api/companies";
import { forgetLastCompany } from "@/lib/last-company";

/** Spec §5: the bank goes only when the operator ticks the box in the confirm dialog; closing the dialog forgets the tick. */
export function DeleteCompanyCard({ company }: { company: Company }) {
  const t = useTranslations("settings.danger");
  const router = useRouter();
  const remove = useDeleteCompany(company.id);
  const [deleteBank, setDeleteBank] = useState(false);
  const bankId = company.hindsightBankId;

  const confirm = () =>
    remove.mutate(
      { deleteBank },
      {
        onSuccess: () => {
          forgetLastCompany();
          toast.success(t("deleted", { name: company.name }));
          router.push("/");
        },
      },
    );

  return (
    <Card className="border-danger/20">
      <CardHeader className="p-[21px] pb-0">
        <CardTitle className="text-[16px] leading-[22px]">{t("heading")}</CardTitle>
        <CardDescription className="text-[13px] leading-[19px]">{t("description", { name: company.name })}</CardDescription>
      </CardHeader>
      <CardContent className="p-[21px] pt-4">
        <AlertDialog
          onOpenChange={(open) => {
            if (!open) setDeleteBank(false);
          }}
        >
          <AlertDialogTrigger asChild>
            <Button variant="destructive" disabled={remove.isPending}>
              <Trash2 />
              {t("delete")}
            </Button>
          </AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>{t("confirmHeading", { name: company.name })}</AlertDialogTitle>
              <AlertDialogDescription>{bankId ? t("confirmDescription", { bankId }) : t("confirmDescriptionNoBank")}</AlertDialogDescription>
            </AlertDialogHeader>
            {bankId ? (
              <div className="flex items-center gap-2">
                <Checkbox id="delete-bank" checked={deleteBank} onCheckedChange={(checked) => setDeleteBank(checked === true)} />
                <Label htmlFor="delete-bank" className="text-[13px]">
                  {t("deleteBank", { bankId })}
                </Label>
              </div>
            ) : null}
            <AlertDialogFooter>
              <AlertDialogCancel>{t("cancel")}</AlertDialogCancel>
              <AlertDialogAction className={buttonVariants({ variant: "destructive" })} onClick={confirm}>
                {t("confirm")}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </CardContent>
    </Card>
  );
}
