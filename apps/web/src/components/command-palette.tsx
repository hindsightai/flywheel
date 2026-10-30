"use client";

import { useEffect, useState } from "react";
import { ArrowRight, Bot, Building2, Clock, ListChecks, Plus, Search } from "lucide-react";
import { useTranslations } from "next-intl";
import { CommandDialog, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@hindsight-os/ui";
import { useRouter } from "@/i18n/navigation";
import { useAgents } from "@/lib/api/agents";
import { useCompanies } from "@/lib/api/companies";
import { flattenTasks, useTasks } from "@/lib/api/tasks";
import { rememberLastCompany } from "@/lib/last-company";
import { setPaletteOpen, usePaletteOpen } from "@/lib/palette-store";
import { useRecentTasks } from "@/lib/recent-tasks";
import { useDebouncedValue } from "@/lib/use-debounced-value";
import { CreateCompanyDialog } from "@/components/create-company-dialog";
import { ALL_NAV_ITEMS, companyHref } from "@/components/nav-items";

const IDENTIFIER = /^[A-Za-z][A-Za-z0-9]{1,15}-\d{1,8}$/;

/**
 * ⌘K / Ctrl+K palette: the viewer's recent tasks, every page (the ten in the sidebar, the folded ones, settings),
 * agents, a task search, and companies. Typing an identifier puts "Open ACME-12" first. Open state lives in a store
 * so the sidebar's Search entry and the shortcut open the same dialog; `trigger={false}` renders no button.
 */
export function CommandPalette({ slug, trigger = true }: { slug?: string | undefined; trigger?: boolean }) {
  const t = useTranslations("palette");
  const tn = useTranslations("nav");
  const router = useRouter();
  const open = usePaletteOpen();
  const setOpen = setPaletteOpen;
  const companies = useCompanies();
  const current = companies.data?.find((c) => c.slug === slug);
  const companyId = current?.id ?? "";
  const agents = useAgents(companyId, { enabled: companyId !== "" });
  const [query, setQuery] = useState("");
  const q = useDebouncedValue(query.trim(), 150);
  // Spec §8: task search. Two characters or more, debounced, through GET .../tasks?q=.
  const search = useTasks(companyId, { q }, { enabled: companyId !== "" && q.length >= 2 });
  const tasks = flattenTasks(search.data);
  const recents = useRecentTasks(companyId || null);
  const identifier = IDENTIFIER.test(q) ? q.toUpperCase() : null;
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setPaletteOpen(!open);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open]);

  const go = (href: string) => {
    setOpen(false);
    setQuery("");
    router.push(href);
  };

  return (
    <>
      {/* Below `sm` the label and the shortcut hint are off — a phone has no ⌘K and the header has no room — so the
          button carries its own name and stays the same control. */}
      {trigger ? (
        <button
          type="button"
          aria-label={t("open")}
          onClick={() => setOpen(true)}
          className="inline-flex h-7 shrink-0 items-center gap-2 rounded-xl border border-border bg-transparent px-2 text-[11px] font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground"
        >
          <Search className="size-3.5 shrink-0" />
          <span className="hidden sm:inline">{t("open")}</span>
          <kbd className="hidden rounded-[6px] border border-border bg-muted px-1 font-mono text-[10px] text-muted-foreground sm:inline-block">⌘K</kbd>
        </button>
      ) : null}
      <CommandDialog
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (!next) setQuery("");
        }}
        title={t("title")}
        description={t("description")}
      >
        <CommandInput placeholder={t("placeholder")} value={query} onValueChange={setQuery} />
        <CommandList>
          <CommandEmpty>{t("empty")}</CommandEmpty>
          {slug && identifier ? (
            <CommandGroup heading={t("jump")}>
              <CommandItem value={`open ${identifier}`} onSelect={() => go(`/c/${slug}/tasks/${identifier}`)}>
                <ArrowRight />
                {t("openIdentifier", { identifier })}
              </CommandItem>
            </CommandGroup>
          ) : null}
          {slug && recents.length > 0 && q.length < 2 ? (
            <CommandGroup heading={t("recent")}>
              {recents.map((task) => (
                <CommandItem key={task.identifier} value={`recent ${task.identifier} ${task.title}`} onSelect={() => go(`/c/${slug}/tasks/${task.identifier}`)}>
                  <Clock />
                  <span className="font-mono text-[12px] text-muted-foreground">{task.identifier}</span>
                  <span>{task.title}</span>
                </CommandItem>
              ))}
            </CommandGroup>
          ) : null}
          {slug ? (
            <CommandGroup heading={t("navigate")}>
              {ALL_NAV_ITEMS.map((item) => (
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
          {slug && tasks.length > 0 ? (
            <CommandGroup heading={t("tasks")}>
              {tasks.map((task) => (
                <CommandItem key={task.id} value={`task ${task.identifier} ${task.title}`} onSelect={() => go(`/c/${slug}/tasks/${task.identifier}`)}>
                  <ListChecks />
                  <span className="font-mono text-[12px] text-muted-foreground">{task.identifier}</span>
                  <span>{task.title}</span>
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
                  go(`/c/${c.slug}`);
                }}
              >
                <Building2 />
                {c.name}
              </CommandItem>
            ))}
            {/* P2 decision 4: this opens the dialog. It used to open `/auth`, which signs the person in again. */}
            <CommandItem
              value="create organization"
              onSelect={() => {
                setOpen(false);
                setQuery("");
                setCreating(true);
              }}
            >
              <Plus />
              {t("createCompany")}
            </CommandItem>
          </CommandGroup>
        </CommandList>
      </CommandDialog>
      <CreateCompanyDialog open={creating} onOpenChange={setCreating} />
    </>
  );
}
