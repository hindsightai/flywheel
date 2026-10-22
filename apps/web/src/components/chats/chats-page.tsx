"use client";

import { MessagesSquare } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button, Card, CardContent } from "@hindsight-os/ui";
import { Link, useRouter } from "@/i18n/navigation";
import { useAgents } from "@/lib/api/agents";
import { useChats, useOpenBoardChat, useOpenChat } from "@/lib/api/chats";
import { isApiError } from "@/lib/api/client";
import { PageContainer, PageHeader } from "@/components/app-shell";
import { useCompany } from "@/components/company-context";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { CardSkeleton } from "@/components/page-skeleton";

/**
 * Who you can talk to, and what you have said.
 *
 * A conversation is a task, so opening one navigates to that task — there is no second thread view to build
 * or keep in step. The board-room conversation is the same thing with the company's CEO, and gets a button
 * rather than a page.
 */
export function ChatsPage() {
  const company = useCompany();
  const t = useTranslations("chats");
  const router = useRouter();
  const chats = useChats(company.id);
  const agents = useAgents(company.id);
  const open = useOpenChat(company.id);
  const board = useOpenBoardChat(company.id);

  if (chats.isPending) return <CardSkeleton />;
  // 404 here means the instance has the surface turned off, which is a sentence rather than an error.
  if (chats.error) {
    return (
      <PageContainer>
        <PageHeader title={t("title")} description={t("subtitle")} />
        {isApiError(chats.error, "not_found") ? <EmptyState icon={MessagesSquare} title={t("off")} description={t("offHint")} /> : <ErrorState error={chats.error} onRetry={() => void chats.refetch()} />}
      </PageContainer>
    );
  }

  const live = (agents.data ?? []).filter((agent) => agent.status !== "retired");
  const go = (identifier: string) => router.push(`/c/${company.slug}/tasks/${identifier}`);

  return (
    <PageContainer>
      <PageHeader
        title={t("title")}
        description={t("subtitle")}
        actions={
          <Button variant="gradient" disabled={board.isPending} onClick={() => board.mutate(undefined, { onSuccess: (task) => go(task.identifier) })}>
            {t("boardChat")}
          </Button>
        }
      />
      {chats.data.items.length > 0 ? (
        <section className="flex flex-col gap-2">
          <h2 className="text-[11px] font-semibold uppercase tracking-[1.045px] text-muted-foreground">{t("yours")}</h2>
          <Card>
            <CardContent className="flex flex-col divide-y divide-border/40 p-0">
              {chats.data.items.map((chat) => (
                <Link key={chat.id} href={`/c/${company.slug}/tasks/${chat.identifier}`} className="flex items-center gap-3 px-[21px] py-3 hover:bg-muted/40">
                  <span className="min-w-0 flex-1 truncate text-[13px] text-foreground">{chat.title}</span>
                  <span className="shrink-0 text-[12px] text-muted-foreground">{new Date(chat.updatedAt).toLocaleDateString()}</span>
                </Link>
              ))}
            </CardContent>
          </Card>
        </section>
      ) : null}
      <section className="flex flex-col gap-2">
        <h2 className="text-[11px] font-semibold uppercase tracking-[1.045px] text-muted-foreground">{t("start")}</h2>
        {live.length === 0 ? (
          <EmptyState icon={MessagesSquare} title={t("noAgents")} description={t("noAgentsHint")} />
        ) : (
          <Card>
            <CardContent className="flex flex-col divide-y divide-border/40 p-0">
              {live.map((agent) => (
                <div key={agent.id} className="flex items-center gap-3 px-[21px] py-3">
                  <span className="min-w-0 flex-1 truncate text-[13px] text-foreground">{agent.name}</span>
                  <span className="shrink-0 text-[12px] text-muted-foreground">{agent.title}</span>
                  <Button variant="outline" size="sm" disabled={open.isPending} onClick={() => open.mutate(agent.slug, { onSuccess: (task) => go(task.identifier) })}>
                    {t("talk")}
                  </Button>
                </div>
              ))}
            </CardContent>
          </Card>
        )}
      </section>
    </PageContainer>
  );
}
