import * as React from "react";
import { cn } from "../lib/utils";

export interface SubNavItem {
  key: string;
  href: string;
  label: string;
  icon?: React.ReactNode;
  active?: boolean;
  /** A small count or badge on the right. */
  trailing?: React.ReactNode;
}

export interface SubNavGroup {
  key: string;
  label?: string;
  items: SubNavItem[];
}

export interface SubNavProps extends React.HTMLAttributes<HTMLElement> {
  groups: SubNavGroup[];
  /** The router's Link; defaults to a plain anchor. */
  linkComponent?: React.ElementType;
  /** Something above the groups, such as a "Back to" link. */
  header?: React.ReactNode;
  /** Something below the groups, such as a closed group the person opens. */
  footer?: React.ReactNode;
}

/**
 * P9: the vertical sub-navigation a settings area, an agent page or a routine page carries on its left. Groups with
 * a small-caps label, items with an icon and a label, the active one filled the way the sidebar fills its own.
 */
export function SubNav({ groups, linkComponent: Link = "a", header, footer, className, ...props }: SubNavProps) {
  return (
    <nav className={cn("flex w-[220px] shrink-0 flex-col gap-4", className)} {...props}>
      {header}
      {groups.map((group) => (
        <div key={group.key} className="flex flex-col gap-1">
          {group.label ? <div className="px-3 pb-1 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{group.label}</div> : null}
          <ul className="flex flex-col gap-0.5">
            {group.items.map((item) => (
              <li key={item.key}>
                <Link
                  href={item.href}
                  aria-current={item.active ? "page" : undefined}
                  className={cn(
                    "flex h-8 items-center gap-2.5 rounded-md px-3 text-[13px] transition-colors",
                    item.active ? "bg-accent font-medium text-foreground" : "text-muted-foreground hover:bg-accent/60 hover:text-foreground",
                  )}
                >
                  {item.icon ? <span className="flex size-4 shrink-0 items-center justify-center [&>svg]:size-4">{item.icon}</span> : null}
                  <span className="min-w-0 flex-1 truncate">{item.label}</span>
                  {item.trailing}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      ))}
      {footer}
    </nav>
  );
}
