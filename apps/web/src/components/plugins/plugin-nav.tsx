"use client";

import { Puzzle } from "lucide-react";
import { cn } from "@hindsight-os/ui";
import { Link, usePathname } from "@/i18n/navigation";
import { useCompanyMaybe } from "@/components/company-context";
import { useCompanyPlugins } from "@/lib/api/plugins";

/**
 * The pages plugins add to the sidebar, below the product's own company entries.
 *
 * Read from the company's own list, so a plugin turned on for one company shows up there and nowhere else;
 * an entry is a page the plugin declared with `nav: "company"`, in the order it asked for. Renders nothing
 * outside a company or when no plugin has a page, so the sidebar is unchanged for everybody who has none.
 */
export function PluginNav({ slug, collapsed, labelClassName }: { slug: string; collapsed: boolean; labelClassName?: string | undefined }) {
  const company = useCompanyMaybe();
  const pathname = usePathname();
  const plugins = useCompanyPlugins(company?.id ?? "", Boolean(company));
  if (!company) return null;
  const entries = (plugins.data?.items ?? [])
    .flatMap((plugin) => plugin.ui.filter((page) => page.kind === "page" && page.nav === "company").map((page) => ({ plugin, page })))
    .sort((a, b) => a.page.order - b.page.order || a.page.displayName.localeCompare(b.page.displayName));
  if (entries.length === 0) return null;
  return (
    <ul className="space-y-1" data-testid="plugin-nav">
      {entries.map(({ plugin, page }) => {
        const href = `/c/${slug}/p/${plugin.pluginKey}/${page.key}`;
        const active = pathname === href || pathname.startsWith(`${href}/`);
        return (
          <li key={`${plugin.pluginKey}:${page.key}`}>
            <Link
              href={href}
              aria-current={active ? "page" : undefined}
              title={page.displayName}
              className={cn(
                "flex w-full items-center gap-3 rounded-lg py-3 text-sm font-medium transition-all",
                active ? "bg-primary-gradient text-white shadow-sm" : "text-muted-foreground hover:bg-accent hover:text-accent-foreground",
                collapsed ? "justify-center px-0" : "justify-center px-0 md:justify-start md:px-4",
              )}
            >
              <Puzzle className="size-5 shrink-0" />
              {collapsed ? null : <span className={cn("hidden min-w-0 flex-1 truncate md:block", labelClassName)}>{page.displayName}</span>}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
