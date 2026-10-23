import * as React from "react";
import { cn } from "../lib/utils";

export interface SectionLabelProps extends React.HTMLAttributes<HTMLHeadingElement> {
  count?: number | undefined;
  /** Right-aligned: a "View all" link, a small button. */
  action?: React.ReactNode;
  as?: "h2" | "h3" | "div";
}

/** P9 rule 3: the one section heading. 11px, semibold, small caps, muted; a count in tabular figures; an action on the right. */
export function SectionLabel({ count, action, as: Tag = "h2", className, children, ...props }: SectionLabelProps) {
  return (
    <div className={cn("flex items-center justify-between gap-3", className)}>
      <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
        <Tag className="text-[11px] font-semibold uppercase tracking-wider" {...props}>
          {children}
        </Tag>
        {/* Beside the heading, not inside it: a region named by the heading should be "Needs you", not "Needs you 3". */}
        {count !== undefined ? <span className="font-medium tabular-nums opacity-70">{count}</span> : null}
      </div>
      {action ? <div className="flex shrink-0 items-center gap-2 text-[12px]">{action}</div> : null}
    </div>
  );
}
