import { Skeleton } from "@hindsight-os/ui";
import { PageContainer } from "@/components/app-shell";

/** A page header and one content block, used by loading.tsx and by pages before their first query resolves. */
export function PageSkeleton() {
  return (
    <PageContainer>
      <div data-testid="page-skeleton" aria-busy="true" className="flex flex-col gap-6">
        <div className="flex flex-col gap-2">
          <Skeleton className="h-[22px] w-48" />
          <Skeleton className="h-4 w-80" />
        </div>
        <Skeleton className="h-64 w-full rounded-[16px]" />
      </div>
    </PageContainer>
  );
}

export function TableSkeleton({ rows = 3 }: { rows?: number }) {
  return (
    <div data-testid="table-skeleton" aria-busy="true" className="flex flex-col gap-px overflow-hidden rounded-xl ring-1 ring-border/60 bg-card">
      <Skeleton className="h-9 w-full rounded-none" />
      {Array.from({ length: rows }, (_, i) => (
        <Skeleton key={i} className="h-12 w-full rounded-none opacity-60" />
      ))}
    </div>
  );
}

export function CardSkeleton({ className }: { className?: string | undefined }) {
  return <Skeleton data-testid="card-skeleton" aria-busy="true" className={["h-40 w-full rounded-[16px]", className].filter(Boolean).join(" ")} />;
}
