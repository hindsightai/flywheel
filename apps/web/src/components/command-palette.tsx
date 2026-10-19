"use client";

import { useEffect, useState } from "react";
import { Bot, Building2, Plus, Search } from "lucide-react";
import { useTranslations } from "next-intl";
import { CommandDialog, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@hindsight-os/ui";
import { useRouter } from "@/i18n/navigation";
import { useAgents } from "@/lib/api/agents";
import { useCompanies } from "@/lib/api/companies";
import { rememberLastCompany } from "@/lib/last-company";
import { companyHref, NAV_ITEMS } from "@/components/nav-items";

/** ⌘K / Ctrl+K palette. Navigation, agents, and companies now; task search joins in phase 5. */
export function CommandPalette({ slug }: { slug?: string | undefined }) {
  const t = useTranslations("palette");
  const tn = useTranslations("nav");
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const companies = useCompanies();
  const current = companies.data?.find((c) => c.slug === slug);
  const companyId = current?.id ?? "";
  const agents = useAgents(companyId, { enabled: companyId !== "" });

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setOpen((value) => !value);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const go = (href: string) => {
    setOpen(false);
    router.push(href);
  };

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex h-7 items-center gap-2 rounded-xl border border-border bg-transparent px-2 text-[11px] font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground"
      >
        <Search className="size-3.5" />
        <span>{t("open")}</span>
        <kbd className="rounded-[6px] border border-border bg-muted px-1 font-mono text-[10px] text-muted-foreground">⌘K</kbd>
      </button>
      <CommandDialog open={open} onOpenChange={setOpen} title={t("title")} description={t("description")}>
        <CommandInput placeholder={t("placeholder")} />
        <CommandList>
          <CommandEmpty>{t("empty")}</CommandEmpty>
          {slug ? (
            <CommandGroup heading={t("navigate")}>
              {NAV_ITEMS.map((item) => (
                <CommandItem key={item.id} value={`nav ${tn(item.id)}`} onSelect={() => go(companyHref(slug, item.segment))}>
                  <item.icon />
                  {tn(item.id)}
                </CommandItem>
              ))}
            </CommandGroup>
          ) : null}
          {slug && agents.data && agents.data.length > 0 ? (
            <CommandGroup heading={t("agents")}>
              {agents.data.map((agent) => (
                <CommandItem key={agent.id} value={`agent ${agent.name} ${agent.title}`} onSelect={() => go(`/c/${slug}/agents/${agent.id}`)}>
                  <Bot />
                  <span>{agent.name}</span>
                  <span className="text-muted-foreground">{agent.title}</span>
                </CommandItem>
              ))}
            </CommandGroup>
          ) : null}
          <CommandGroup heading={t("companies")}>
            {companies.data?.map((c) => (
              <CommandItem
                key={c.id}
                value={`company ${c.name}`}
                onSelect={() => {
                  rememberLastCompany(c.slug);
                  go(`/c/${c.slug}/overview`);
                }}
              >
                <Building2 />
                {c.name}
              </CommandItem>
            ))}
            <CommandItem value="create company" onSelect={() => go("/companies/new")}>
              <Plus />
              {t("createCompany")}
            </CommandItem>
          </CommandGroup>
        </CommandList>
      </CommandDialog>
    </>
  );
}
