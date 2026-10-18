import { cn } from "../lib/utils";

/**
 * Standard shadcn Skeleton primitive. Use for loading placeholders so cards
 * keep their final shape during the API round-trip instead of collapsing to
 * an empty state. Animate-pulse uses Tailwind's built-in keyframes which
 * respect prefers-reduced-motion automatically.
 */
function Skeleton({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn("animate-pulse rounded-md bg-muted", className)}
      {...props}
    />
  );
}

export { Skeleton };
