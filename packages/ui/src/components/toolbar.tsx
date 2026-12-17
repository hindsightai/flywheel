"use client";

import * as React from "react";
import { Search } from "lucide-react";
import { cn } from "../lib/utils";
import { IconButton, type IconButtonProps } from "./icon-button";
import { Tooltip, TooltipContent, TooltipTrigger } from "./tooltip";

/** P9: the row above a list. A search box, segments of icon buttons, single icon buttons; 8px apart; wraps on a phone. */
export function Toolbar({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div role="toolbar" className={cn("flex flex-wrap items-center gap-2", className)} {...props} />;
}

export interface ToolbarSearchProps extends Omit<React.InputHTMLAttributes<HTMLInputElement>, "type"> {
  /** Required: the box has no visible label. */
  "aria-label": string;
}

function ToolbarSearch({ className, ...props }: ToolbarSearchProps) {
  return (
    <label className={cn("relative flex h-8 w-60 max-w-full items-center", className)}>
      <Search className="pointer-events-none absolute left-2.5 size-3.5 text-muted-foreground" aria-hidden />
      <input
        type="search"
        className="h-full w-full rounded-md border border-border bg-card pl-8 pr-2 text-[13px] text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary/40"
        {...props}
      />
    </label>
  );
}

/** A group of icon buttons that reads as one control: shared border, dividers between, the active one filled. */
function ToolbarSegment({ className, children, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div role="group" className={cn("inline-flex h-8 items-center overflow-hidden rounded-md border border-border bg-card [&>button]:h-full [&>button]:rounded-none [&>button+button]:border-l [&>button+button]:border-border", className)} {...props}>
      {children}
    </div>
  );
}

export interface ToolbarButtonProps extends IconButtonProps {
  /** Shown as a tooltip; the aria-label stays the accessible name. */
  hint?: string | undefined;
}

function ToolbarButton({ hint, className, variant = "ghost", ...props }: ToolbarButtonProps) {
  const button = <IconButton variant={variant} className={cn("size-8 rounded-md", className)} {...props} />;
  if (!hint) return button;
  return (
    <Tooltip>
      <TooltipTrigger asChild>{button}</TooltipTrigger>
      <TooltipContent>{hint}</TooltipContent>
    </Tooltip>
  );
}

function ToolbarSpacer() {
  return <div className="min-w-0 flex-1" />;
}

Toolbar.Search = ToolbarSearch;
Toolbar.Segment = ToolbarSegment;
Toolbar.Button = ToolbarButton;
Toolbar.Spacer = ToolbarSpacer;
