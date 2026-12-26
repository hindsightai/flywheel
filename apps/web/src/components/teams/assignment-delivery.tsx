"use client";

import type { FunctionDashboardLifecycle } from "@hindsightai/shared";
import { useTranslations } from "next-intl";
import { Link } from "@/i18n/navigation";
import { companyHref, workProductHref } from "@/components/nav-items";

export function AssignmentDelivery({ delivery, slug }: { delivery: NonNullable<FunctionDashboardLifecycle["delivery"]>; slug: string }) {
  const t = useTranslations("assignmentDelivery");
  const taskHref = companyHref(slug, `tasks/${delivery.identifier}`);
  return (
    <section className="min-w-0 space-y-3" aria-label={delivery.title}>
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <span className="text-muted-foreground" role="status">
          {delivery.followUpThread === undefined ? t(delivery.phase) : t("noReply")}
          {delivery.followUpThread && (
            <>
              {" "}
              <Link href={companyHref(slug, `inbox?view=all&item=${delivery.followUpThread}`)} className="text-info-text hover:underline">
                {t("followUp")}
              </Link>
            </>
          )}
        </span>
        <Link href={taskHref} className="text-info-text hover:underline">
          {t(delivery.followUpThread === null ? "followUpTask" : "task")} · {delivery.identifier}
        </Link>
      </div>
      <h2 className="break-words text-xl font-semibold">{delivery.title}</h2>
      {delivery.outputs.length > 0 && (
        <ul className="divide-y divide-border border-y border-border text-sm">
          {delivery.outputs.map((item) => (
            <li key={item.key}>
              {item.workProductId ? (
                <Link
                  href={workProductHref(slug, item.workProductId)}
                  className="flex items-center justify-between gap-4 py-3 hover:underline"
                >
                  <span className="min-w-0 break-words font-medium">{item.title}</span>
                  <span className="shrink-0 text-info-text">{t("open")}</span>
                </Link>
              ) : (
                <div className="flex items-center justify-between gap-4 py-3 text-muted-foreground">
                  <span className="min-w-0 break-words">{item.title}</span>
                  <span className="shrink-0">{t("planned")}</span>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
