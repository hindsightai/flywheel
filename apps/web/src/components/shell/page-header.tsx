"use client";

import { ChevronRight, Menu, PanelLeftClose, PanelLeftOpen } from "lucide-react";
import { useTranslations } from "next-intl";
import { cn, IconButton } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { useShell } from "@/components/shell/shell-context";

export interface Crumb {
  label: React.ReactNode;
  href?: string | undefined;
  /** Rendered in mono: an identifier. */
  mono?: boolean | undefined;
}

export interface PageHeaderProps {
  /** The section's name, in small caps: "Tasks", "Agents". On a detail page it is the first crumb and links back. */
  title: string;
  /** Where the section's name links on a detail page; with no crumbs it is text. */
  titleHref?: string | undefined;
  /** The rest of the breadcrumb: the entity's name, then its identifier. */
  crumbs?: readonly Crumb[] | undefined;
  /** False when the body carries the page's h1, as the task page does with the task's title. */
  titleIsHeading?: boolean | undefined;
  /**
   * Kept so the fifty call sites keep compiling; no longer rendered. P9 rule 3: the body never repeats the page's name,
   * and a sentence under a small-caps label was decoration. Where a sentence was useful it moved into the empty state.
   */
  description?: string | undefined;
  actions?: React.ReactNode;
  /** `aria-label` for the actions group; defaults to the section's name. */
  className?: string | undefined;
}

/**
 * P9 W1: a 48px row at the top of every page inside an organization, sticky to the scroller. Left: the rail toggle, the
 * section in small caps, a breadcrumb on detail pages. Right: the page's actions, at most one of them filled. It
 * pulls itself out of the container's padding so it spans the container edge to edge.
 */
export function PageHeader({ title, titleHref, crumbs, actions, className, titleIsHeading = true }: PageHeaderProps) {
  const t = useTranslations("nav");
  const { collapsed, toggle, setDrawerOpen } = useShell();
  const hasCrumbs = Boolean(crumbs && crumbs.length > 0);
  // A page whose body carries its own title keeps one h1: the section name is then a plain crumb.
  const Title = titleIsHeading ? "h1" : "span";
  return (
    <header data-testid="page-header" className={cn("sticky top-0 z-20 -mx-6 -mt-6 flex h-12 shrink-0 items-center gap-3 border-b border-border bg-background/95 px-4 backdrop-blur", className)}>
      {/* Below 768px the rail is icons only. This button opens the full rail as a drawer. */}
      <IconButton aria-label={t("openMenu")} aria-haspopup="dialog" onClick={() => setDrawerOpen(true)} className="md:hidden">
        <Menu />
      </IconButton>
      <IconButton aria-label={collapsed ? t("expand") : t("collapse")} aria-expanded={!collapsed} onClick={toggle} className="hidden md:inline-flex">
        {collapsed ? <PanelLeftOpen /> : <PanelLeftClose />}
      </IconButton>
      <nav aria-label={t("breadcrumb")} className="flex min-w-0 flex-1 items-center gap-1.5 text-[12px]">
        <Title className={cn("shrink-0 text-[11px] font-semibold uppercase tracking-wider", hasCrumbs ? "text-muted-foreground" : "text-foreground")}>
          {hasCrumbs && titleHref ? (
            <Link href={titleHref} className="hover:text-foreground">
              {title}
            </Link>
          ) : (
            title
          )}
        </Title>
        {crumbs?.map((crumb, index) => (
          <span key={index} className="flex min-w-0 items-center gap-1.5">
            <ChevronRight className="size-3 shrink-0 text-muted-foreground" aria-hidden />
            {crumb.href ? (
              <Link href={crumb.href} className={cn("min-w-0 truncate text-foreground hover:underline", crumb.mono && "font-mono text-muted-foreground")}>
                {crumb.label}
              </Link>
            ) : (
              <span className={cn("min-w-0 truncate text-[13px] font-medium text-foreground", crumb.mono && "font-mono text-[12px] font-normal text-muted-foreground")}>{crumb.label}</span>
            )}
          </span>
        ))}
      </nav>
      {actions ? <div className="flex shrink-0 items-center gap-2">{actions}</div> : null}
    </header>
  );
}
