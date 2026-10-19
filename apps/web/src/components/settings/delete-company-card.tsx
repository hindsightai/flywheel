"use client";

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
} from "@hindsight-os/ui";
import { useRouter } from "@/i18n/navigation";
import { useDeleteCompany } from "@/lib/api/companies";
import { forgetLastCompany } from "@/lib/last-company";

/** Deleting a company always deletes its memory too (`deleteBank=true`); the dialog asks once and names no internals. */
export function DeleteCompanyCard({ company }: { company: Company }) {
  const t = useTranslations("settings.danger");
  const router = useRouter();
  const remove = useDeleteCompany(company.id);

  const confirm = () =>
    remove.mutate(
      { deleteBank: true },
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
        <AlertDialog>
          <AlertDialogTrigger asChild>
            <Button variant="destructive" disabled={remove.isPending}>
              <Trash2 />
              {t("delete")}
            </Button>
          </AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>{t("confirmHeading", { name: company.name })}</AlertDialogTitle>
              <AlertDialogDescription>{t("confirmDescription")}</AlertDialogDescription>
            </AlertDialogHeader>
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
