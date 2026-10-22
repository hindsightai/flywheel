"use client";

import { useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Button, Card, CardContent, Input } from "@hindsight-os/ui";
import { useApproveCliAuth, useSession } from "@/lib/api/auth";
import { Field } from "@/components/field";

/**
 * The browser half of a terminal login: the person types the short code their terminal is showing.
 *
 * Two buttons, not one. Somebody who did not start a login and sees this page should be able to say no, and
 * the short code is the only thing that identifies which attempt they are refusing.
 */
export function CliAuthForm() {
  const t = useTranslations("cliAuth");
  const session = useSession();
  const decide = useApproveCliAuth();
  const [userCode, setUserCode] = useState("");
  const signedIn = session.data?.user != null;
  const code = userCode.trim().toUpperCase();

  const submit = (event: FormEvent, decision: "approve" | "cancel") => {
    event.preventDefault();
    if (!code || decide.isPending) return;
    decide.mutate({ userCode: code, decision }, { onSuccess: () => { setUserCode(""); toast.success(decision === "approve" ? t("approved") : t("cancelled")); } });
  };

  return (
    <Card>
      <CardContent className="p-[21px]">
        <form onSubmit={(event) => submit(event, "approve")} className="flex flex-col gap-5" noValidate>
          <Field id="cli-code" label={t("code")} hint={t("codeHint")}>
            <Input id="cli-code" value={userCode} onChange={(e) => setUserCode(e.target.value)} autoFocus placeholder="XXXX-XXXX" className="font-mono uppercase" maxLength={9} />
          </Field>
          {signedIn ? null : <p className="text-[12px] text-warning">{t("signInFirst")}</p>}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" disabled={!code || decide.isPending} onClick={(event) => submit(event, "cancel")}>
              {t("refuse")}
            </Button>
            <Button type="submit" variant="gradient" disabled={!code || decide.isPending || !signedIn}>
              {decide.isPending ? t("working") : t("approve")}
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
