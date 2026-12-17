"use client";

import * as React from "react";
import { X } from "lucide-react";
import { cn } from "../lib/utils";
import { IconButton } from "./icon-button";

export interface AnnouncementBannerProps extends React.HTMLAttributes<HTMLDivElement> {
  title: string;
  description?: string;
  cta?: { label: string; onClick: () => void };
  onDismiss?: () => void;
  /** "brand" is the Kit gradient strip; "warning" is the flat warning tint used for outages. */
  tone?: "brand" | "warning";
}

export function AnnouncementBanner({ title, description, cta, onDismiss, tone = "brand", className, ...props }: AnnouncementBannerProps) {
  return (
    <div
      role={tone === "warning" ? "alert" : "status"}
      className={cn(
        "flex items-center gap-3 px-4 py-2 text-[13px]",
        tone === "brand" ? "bg-primary-gradient text-fg-on-accent" : "bg-warning/10 border-b border-warning/20 text-foreground",
        className,
      )}
      {...props}
    >
      <div className="min-w-0 flex-1">
        <span className="font-semibold">{title}</span>
        {description ? <span className={cn("ml-2", tone === "brand" ? "opacity-90" : "text-muted-foreground")}>{description}</span> : null}
      </div>
      {cta ? (
        // Translucent white overlays are the one non-token color: a mode-invariant overlay on the mode-invariant brand gradient.
        <button type="button" onClick={cta.onClick} className={cn("shrink-0 rounded-xl px-3 py-1 text-[11px] font-semibold", tone === "brand" ? "bg-white/15 hover:bg-white/25" : "border border-border bg-card hover:bg-accent")}>
          {cta.label}
        </button>
      ) : null}
      {onDismiss ? (
        // Translucent white overlays are the one non-token color: a mode-invariant overlay on the mode-invariant brand gradient.
        <IconButton aria-label="Dismiss" variant="ghost" onClick={onDismiss} className={tone === "brand" ? "text-fg-on-accent hover:bg-white/15 hover:text-fg-on-accent" : undefined}>
          <X />
        </IconButton>
      ) : null}
    </div>
  );
}
