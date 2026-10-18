import * as React from "react";
import { TrendingDown, TrendingUp, Minus } from "lucide-react";
import { cn, formatCompact } from "../lib/utils";

export interface StatTileProps extends React.HTMLAttributes<HTMLDivElement> {
  label: string;
  value: number;
  trend?: string;
  trendDirection?: "up" | "down" | "neutral";
  icon?: React.ReactNode;
  /** Tailwind background class for the 40px icon badge, e.g. "bg-info/10". */
  iconBadgeClassName?: string;
}

const trendColor = { up: "text-success", down: "text-danger", neutral: "text-muted-foreground" } as const;
const TrendIcon = { up: TrendingUp, down: TrendingDown, neutral: Minus } as const;

/** Kit StatTile: 22px semibold tabular value, 11px label, trend always paired with an icon. */
export function StatTile({ label, value, trend, trendDirection = "neutral", icon, iconBadgeClassName, className, ...props }: StatTileProps) {
  const Icon = TrendIcon[trendDirection];
  return (
    <div className={cn("flex items-center gap-3 rounded-[16px] border border-border bg-card p-[21px]", className)} {...props}>
      {icon ? (
        <span className={cn("flex size-10 shrink-0 items-center justify-center rounded-[12px] [&_svg]:size-[18px]", iconBadgeClassName ?? "bg-primary/10 text-primary")}>
          {icon}
        </span>
      ) : null}
      <div className="min-w-0">
        <div className="text-[11px] font-medium text-muted-foreground">{label}</div>
        <div className="flex items-baseline gap-2">
          <span title={value.toLocaleString("en-US")} className="text-[22px] font-semibold leading-[22px] tracking-[-0.55px] tabular-nums text-foreground">
            {formatCompact(value)}
          </span>
          {trend ? (
            <span className={cn("inline-flex items-center gap-1 text-[11px] font-medium", trendColor[trendDirection])}>
              <Icon className="size-3" aria-hidden />
              {trend}
            </span>
          ) : null}
        </div>
      </div>
    </div>
  );
}
