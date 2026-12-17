import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "../lib/utils";

// Kit three-layer rule: background at 10% opacity, border at 20%, text at full color.
const badgeVariants = cva(
  // `w-fit`: a flex column stretches its children, and a badge keeps the width of its words.
  "inline-flex w-fit items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium leading-4",
  {
    variants: {
      variant: {
        default: "bg-primary/10 border-primary/20 text-info-text",
        success: "bg-success/10 border-success/20 text-success-text",
        warning: "bg-warning/10 border-warning/20 text-warning-text",
        destructive: "bg-danger/10 border-danger/20 text-danger-text",
        info: "bg-info/10 border-info/20 text-info-text",
        neutral: "bg-neutral/10 border-neutral/20 text-muted-foreground",
        outline: "bg-transparent border-border text-foreground",
      },
    },
    defaultVariants: { variant: "default" },
  },
);

export interface BadgeProps extends React.HTMLAttributes<HTMLSpanElement>, VariantProps<typeof badgeVariants> {
  /** Adds a 6px dot before the label for live status. */
  dot?: boolean;
}

export function Badge({ className, variant, dot = false, children, ...props }: BadgeProps) {
  return (
    <span className={cn(badgeVariants({ variant }), className)} {...props}>
      {dot ? <span data-testid="badge-dot" aria-hidden className="size-1.5 rounded-full bg-current" /> : null}
      {children}
    </span>
  );
}

export { badgeVariants };
