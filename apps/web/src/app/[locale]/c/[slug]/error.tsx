"use client";

import { PageContainer } from "@/components/app-shell";
import { ErrorState } from "@/components/error-state";

export default function CompanyError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <PageContainer>
      <ErrorState error={error} onRetry={reset} />
    </PageContainer>
  );
}
