"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { resetHarnessAccount } from "@/lib/harness-cache";
import { useTranslations } from "next-intl";
import { Button, Input } from "@hindsightai/ui";
import { useClaudeLoginSession, useStartClaudeLogin, useSubmitClaudeCode } from "@/lib/api/harnesses";
import { Field } from "@/components/field";

/** Sign in → the page opens in a new tab → paste the code → Signed in. The session is polled by useClaudeLoginSession. */
export function ClaudeSignIn({ companyId, onSignedIn }: { companyId: string; onSignedIn: () => void }) {
  const t = useTranslations("onboarding.connect");
  const start = useStartClaudeLogin();
  const submit = useSubmitClaudeCode();
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const session = useClaudeLoginSession(sessionId);
  const status = session.data?.status;

  const client = useQueryClient();
  const completed = useRef<string | null>(null);
  useEffect(() => {
    if (status === "completed" && sessionId && completed.current !== sessionId) {
      completed.current = sessionId;
      void resetHarnessAccount(client, companyId).then(onSignedIn);
    }
  }, [status, sessionId, onSignedIn, client, companyId]);

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (sessionId && code.trim()) submit.mutate({ id: sessionId, code: code.trim() });
  };

  if (status === "completed") return <p className="text-[13px] font-medium text-success-text">{t("signedIn")}</p>;
  if (!sessionId || status === "failed" || status === "cancelled") {
    return (
      <div className="flex flex-col gap-2">
        {status === "failed" ? (
          <p role="alert" className="text-[12px] leading-[17px] text-danger-text">
            {session.data?.error ?? t("signInFailed")}
          </p>
        ) : null}
        <div className="flex flex-wrap items-center gap-3">
          <Button
            variant="outline"
            disabled={start.isPending}
            onClick={() =>
              start.mutate(companyId, {
                onSuccess: (s) => {
                  setSessionId(s.id);
                  setCode("");
                },
              })
            }
          >
            {start.isPending ? t("signingIn") : t("signIn")}
          </Button>
          <span className="text-[13px] leading-[19px] text-muted-foreground">{t("orTerminal", { command: "claude auth login" })}</span>
        </div>
      </div>
    );
  }
  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-3">
      <p className="text-[13px] leading-[19px] text-muted-foreground">{t("signInHint")}</p>
      {session.data?.url ? (
        <div>
          <Button variant="outline" asChild>
            <a href={session.data.url} target="_blank" rel="noreferrer noopener">
              {t("openSignIn")}
            </a>
          </Button>
        </div>
      ) : (
        <p className="text-[13px] text-muted-foreground">{t("signingIn")}</p>
      )}
      <Field id="claude-code" label={t("code")}>
        <Input id="claude-code" value={code} onChange={(e) => setCode(e.target.value)} autoComplete="off" spellCheck={false} disabled={status !== "waiting_for_code"} />
      </Field>
      <div>
        <Button type="submit" variant="outline" disabled={status !== "waiting_for_code" || !code.trim() || submit.isPending}>
          {t("submitCode")}
        </Button>
      </div>
    </form>
  );
}
