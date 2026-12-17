import * as React from "react";
import { cn } from "../lib/utils";

const sizes = { xs: "size-5 text-[9px]", sm: "size-6 text-[10px]", md: "size-8 text-[12px]", lg: "size-10 text-[14px]" } as const;

export interface AvatarProps extends React.HTMLAttributes<HTMLSpanElement> {
  name: string;
  size?: keyof typeof sizes;
}

export function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const first = parts[0]?.[0] ?? "";
  const last = parts.length > 1 ? (parts[parts.length - 1]?.[0] ?? "") : "";
  return (first + last).toUpperCase() || "?";
}

/** Identity surface: initials on the brand gradient (DESIGN.md "Brand gradient"). */
export function Avatar({ name, size = "md", className, ...props }: AvatarProps) {
  return (
    <span
      role="img"
      aria-label={name}
      className={cn("inline-flex shrink-0 select-none items-center justify-center rounded-full bg-primary-gradient font-semibold text-fg-on-accent", sizes[size], className)}
      {...props}
    >
      {initialsOf(name)}
    </span>
  );
}
