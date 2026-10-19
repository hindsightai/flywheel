"use client";

import { useTranslations } from "next-intl";
import { Button } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { PageContainer } from "@/components/app-shell";
import { ErrorState } from "@/components/error-state";

export default function LocaleError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const t = useTranslations("errors");
  return (
    <main className="min-h-dvh bg-background text-foreground">
      <PageContainer className="py-16">
        <ErrorState
          error={error}
          onRetry={reset}
          action={
            <Button variant="outline" asChild>
              <Link href="/">{t("home")}</Link>
            </Button>
          }
        />
      </PageContainer>
    </main>
  );
}
