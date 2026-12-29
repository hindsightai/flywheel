"use client";

import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { DeliveryStatus } from "@/components/work-products/delivery-status";
import { useTranslations } from "next-intl";
import {
  type BusinessFunction,
  type DashboardLayout,
  type DeliverableField,
  type DashboardWidget,
  type WorkProductListItem,
} from "@hindsightai/shared";
import { Button, Skeleton } from "@hindsightai/ui";
import { Link } from "@/i18n/navigation";
import { useCompany } from "@/components/company-context";
import { ErrorState } from "@/components/error-state";
import { resultPath } from "@/components/work-products/part-of-chip";
import { teamHref, workProductHref } from "@/components/nav-items";
import { useWorkProducts, type WorkProductFilters } from "@/lib/api/work-products";
import { progressQuery } from "@/lib/api/business-functions";
import { matchesSeries } from "@/lib/dashboard-series";
import { renderBlockedSentence } from "@/lib/blocked-reason";
import { formatDateTime, formatDay, formatCalendarMonthDay, formatCalendarDay, formatMeasureValue } from "@/lib/format";
import { useArtifact } from "@/lib/api/artifacts";
import { usePreviewMedia } from "@/components/work-products/sent-out-card";
import { DeliverableMedia, DeliverableText } from "./deliverable-media";
import { summaryOf } from "./deliverable-card";
import { TeamDeliverables } from "./team-deliverables";

type Inventory = Extract<DashboardWidget, { kind: "inventory" }>;
type Props = { widget: Inventory; fn: BusinessFunction; layout: DashboardLayout; teamSlug: string };

function columnNames({ widget, fn, layout }: Props) {
  const type = fn.deliverableTypes.find((type) => type.id === widget.typeId);
  return widget.columns.map((column) =>
    column.kind === "field"
      ? (type?.fields.find((field) => field.name === column.key)?.label ?? column.key)
      : (layout.available.metrics.find((metric) => metric.ref.id === column.series.id && metric.ref.kind === column.series.kind)?.name ??
        "—"),
  );
}

function fieldValue(value: unknown, field: DeliverableField | undefined) {
  if (value == null) return "—";
  if (field?.kind === "date" && typeof value === "string" && Number.isFinite(Date.parse(value)))
    return formatCalendarDay(new Date(value).toISOString().slice(0, 10));
  if (typeof value === "number") return value.toLocaleString();
  if (typeof value === "boolean") return formatMeasureValue(Number(value), "yes_no");
  return typeof value === "object" ? JSON.stringify(value) : String(value);
}

function ItemValues({
  item,
  widget,
  names,
  fields,
  cards = false,
}: {
  item: WorkProductListItem;
  widget: Inventory;
  names: string[];
  fields: DeliverableField[];
  cards?: boolean;
}) {
  const t = useTranslations("progress");
  const company = useCompany();
  const options = progressQuery(company.id, item.function.id, { workProductId: item.id });
  const result = useQuery({ ...options, enabled: widget.columns.some((column) => column.kind === "metric") });
  return (
    <>
      {widget.columns.map((column, index) => {
        let value: React.ReactNode;
        let title: string | undefined;
        if (column.kind === "field") {
          value = fieldValue(
            item.fields[column.key],
            fields.find((field) => field.name === column.key),
          );
        } else {
          const measure = result.data?.measures.find((m) => matchesSeries(m, column.series));
          const headline = measure?.metric ? measure.metric.headline : measure?.points.findLast((p) => p.value !== null);
          title = measure?.metric?.reason ?? (headline ? formatCalendarMonthDay(headline.day) : undefined);
          value = result.isError ? (
            <button className="text-primary underline" onClick={() => void result.refetch()}>
              {t("retryReadings")}
            </button>
          ) : result.isPending ? (
            "…"
          ) : measure && headline?.value != null ? (
            formatMeasureValue(headline.value, measure.unit, measure.metric?.currency)
          ) : (
            "—"
          );
        }
        return cards ? (
          <div key={index} className="flex justify-between gap-2 text-xs">
            <dt>{names[index]}</dt>
            <dd title={title}>{value}</dd>
          </div>
        ) : (
          <td key={index} className="px-2 text-right tabular-nums" title={title}>
            {value}
          </td>
        );
      })}
    </>
  );
}

function filtersFor(widget: Inventory, fn: BusinessFunction): WorkProductFilters {
  return {
    functionId: fn.id,
    typeId: widget.typeId,
    open: widget.filter === "open" ? true : undefined,
    published: widget.filter === "published" ? true : undefined,
  };
}

function useInventoryPage({ fn, widget, layout }: Props) {
  const company = useCompany();
  const [page, setPage] = useState(0);
  const preview = widget.view === "cards" && widget.previewOnly;
  const activeFirst = layout.revision === 0 && widget.view === "table" && widget.filter === "all" &&
    fn.deliverableTypes.some(type => type.id === widget.typeId && !type.isDeliverable);
  const filters = {
    ...filtersFor(widget, fn),
    limit: widget.pageSize + (preview ? 0 : 1),
    offset: preview ? undefined : page * widget.pageSize,
    order: preview ? ("dashboard" as const) : activeFirst ? ("active-first" as const) : undefined,
  };
  const query = useWorkProducts(company.id, filters, true, true);
  const rows = query.data?.items.slice(0, widget.pageSize) ?? [];
  const more = !preview && (query.data?.items.length ?? 0) > widget.pageSize;
  useEffect(() => {
    if (query.isSuccess && !rows.length && page > 0) setPage(page - 1);
  }, [query.isSuccess, rows.length, page]);
  return { query, rows, more, page, setPage };
}

function Pagination({ query, more, page, setPage }: ReturnType<typeof useInventoryPage>) {
  const t = useTranslations("progress");
  return page > 0 || more ? (
    <div className="mt-4 flex justify-end gap-2">
      <Button size="sm" variant="outline" disabled={page === 0 || query.isPlaceholderData} onClick={() => setPage(page - 1)}>
        {t("previousVideos")}
      </Button>
      <Button size="sm" variant="outline" disabled={!more || query.isPlaceholderData} onClick={() => setPage(page + 1)}>
        {t("nextVideos")}
      </Button>
    </div>
  ) : null;
}

function InventoryCards(props: Props) {
  const { widget, fn, teamSlug } = props;
  const company = useCompany();
  const paging = useInventoryPage(props);
  const { query, rows } = paging;
  const t = useTranslations("progress");
  if (query.isError) return <ErrorState error={query.error} onRetry={query.refetch} />;
  if (!query.data) return <Skeleton className="h-32 rounded-lg" aria-busy="true" />;
  const names = columnNames(props);
  const fields = fn.deliverableTypes.find((type) => type.id === widget.typeId)?.fields ?? [];
  const deliverable = fn.deliverableTypes.find((type) => type.id === widget.typeId)?.isDeliverable;
  const destination = widget.filter === "published" || (widget.filter === "all" && deliverable) ? "published" : "work";
  const allHref = teamHref(company.slug, teamSlug, destination) + "?" + new URLSearchParams({ function: fn.id, type: widget.typeId });
  return (
    <>
      <TeamDeliverables
        slug={company.slug}
        companyId={company.id}
        items={rows}
        cardLink={widget.cardLink}
        title={widget.title}
        emptyText={widget.emptyText ?? (widget.previewOnly ? undefined : t("noInventory"))}
        allHref={allHref}
        fields={
          widget.columns.length
            ? (item) => (
                <dl>
                  <ItemValues cards item={item} widget={widget} names={names} fields={fields} />
                </dl>
              )
            : undefined
        }
      />
      <Pagination {...paging} />
    </>
  );
}

function RowPreview({ item, simple, fields, rows }: { rows: readonly WorkProductListItem[]; item: WorkProductListItem; simple: boolean; fields: DeliverableField[] }) {
  const company = useCompany();
  const media = usePreviewMedia(company.id, item.preview);
  const title = item.preview?.title?.trim() || item.title;
  const source = item.preview?.text?.trim() ?? "";
  const excerpt = summaryOf(source) || (source.startsWith(`# ${title}\n`) ? source.slice(title.length + 2).trim() : source);
  // For repeated work about the same subject, prefer values that distinguish the rows.
  const identity = fields.filter(field => field.identity);
  const peers = simple && !media && identity.length ? rows.filter(row => row.id !== item.id && identity.every(field => {
    const value = item.fields?.[field.name];
    return value != null && value !== "" && row.fields?.[field.name] === value;
  })) : [];
  const changed = peers.length ? fields.filter(field => {
    const value = item.fields?.[field.name];
    return field.kind === "number" && typeof value === "number" &&
      peers.some(row => typeof row.fields?.[field.name] === "number" && row.fields[field.name] !== value);
  }).slice(0, 2) : [];
  const facts = changed.length ? changed : simple && (!excerpt || excerpt === title) && !media
    ? fields.filter(field => !field.identity && (field.choice || (field.kind === "number" && field.label) || field.kind === "date"))
      .filter(field => {
        const value = item.fields?.[field.name];
        return typeof value === "number" || typeof value === "boolean" ||
          (typeof value === "string" && value.trim() && value.length <= 80 && !title.includes(value));
      })
      .sort((a, b) => Number(b.choice) - Number(a.choice) || Number(a.kind === "date") - Number(b.kind === "date"))
      .slice(0, 2) : [];
  const completed = !item.stopReason && item.outcome?.status === "completed" && item.outcome.completedAt;
  const handoff = !item.stopReason && item.outcome?.status === "handed_over" && item.outcome.handedOverAt;
  const date = completed || handoff || (!item.stopReason && item.outcome?.status === "published" && item.outcome.completedAt);
  const blocked = item.flags.blocked && item.flags.blockedReason;
  const delivery = useTranslations("deliveryStatus");
  const tasks = useTranslations("tasks.views");
  const status = item.stage && <DeliveryStatus item={item} fallback={item.stage.name} />;
  return (
    <div className="mt-1 space-y-1 text-xs font-normal text-muted-foreground">
      {media && <DeliverableMedia artifact={media} autoPlayable={!!completed && simple}
        className={completed && simple ? "mb-3 mt-3 h-auto max-h-[60dvh] w-auto max-w-full object-contain" : "h-20 max-w-32"} />}
      {simple && item.stage && (
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
          {completed && item.stage.isTerminal && ![delivery("completed"), tasks("done")].includes(item.stage.name) && <span className="font-medium text-foreground">{item.stage.name}</span>}
          <span>{status}{date && <> · <time dateTime={date}>{handoff && peers.length ? formatDateTime(date) : formatDay(date)}</time></>}</span>
        </div>
      )}
      {simple && blocked && <p className="break-words text-warning-text">{renderBlockedSentence(blocked)}</p>}
      {facts.length > 0 && (
        <dl className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-sm">
          {facts.map(field => {
            const value = item.fields[field.name];
            const display = field.choice && typeof value === "string" && /^[a-z]+(?:[-_][a-z]+)+$/.test(value)
              ? value.replace(/[-_]/g, " ")
              : field.kind === "date" && typeof value === "string" && value.includes("T") && Number.isFinite(Date.parse(value))
              ? formatDateTime(value) : fieldValue(value, field);
            return <div key={field.name} className="flex flex-wrap gap-x-1.5">
              <dt className="first-letter:uppercase">{field.label || field.name.replace(/[-_]/g, " ")}</dt>
              <dd className="break-words font-medium text-foreground">{display}</dd>
            </div>;
          })}
        </dl>
      )}
      {!changed.length && excerpt && excerpt !== title && (
        <p className={simple ? "mt-2 max-w-[60ch] text-pretty line-clamp-4 break-words text-sm leading-5" : "line-clamp-2"}>{excerpt}</p>
      )}
      {!simple && status && <p>{status}</p>}
    </div>
  );
}

/** A single finished item can use the full width of the default inventory. */
function FinishedResult({ item }: { item: WorkProductListItem }) {
  const company = useCompany();
  const t = useTranslations("workProduct");
  const dates = useTranslations("publishedWork");
  const { data: media, isPending } = useArtifact(company.id, item.preview?.mediaArtifactId ?? null);
  const title = item.preview?.title?.trim() || item.title;
  const body = item.preview?.text?.trim() ?? "";
  const text = body.startsWith(`# ${title}\n`) ? body.slice(title.length + 2).trim() : body;
  return (
    <article className="grid min-w-0 items-start gap-5 p-5 sm:p-7 md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] md:gap-8">
      {media ? <DeliverableMedia artifact={media} className="max-h-[62dvh] w-auto max-w-full justify-self-center object-contain" />
        : isPending ? <Skeleton aria-busy="true" className="aspect-square w-full" /> : null}
      <div className="min-w-0">
        <p className="text-xs text-muted-foreground">{dates("completedOn", { date: formatDay(item.outcome!.completedAt!) })}</p>
        <h3 className="mt-2 text-balance break-words text-xl font-semibold tracking-tight">{title}</h3>
        {text && <DeliverableText text={text} slug={company.slug} className="mt-4 border-0 bg-transparent p-0" />}
        <Link className="mt-5 inline-block text-sm font-medium text-info-text hover:underline" href={workProductHref(company.slug, item.id)}>
          {t("receipt.history")}
        </Link>
      </div>
    </article>
  );
}

function InventoryTable(props: Props) {
  const t = useTranslations("progress");
  const company = useCompany();
  const { widget, fn } = props;
  const paging = useInventoryPage(props);
  const { query, rows } = paging;
  const names = columnNames(props);
  const fields = fn.deliverableTypes.find((type) => type.id === widget.typeId)?.fields ?? [];
  const simple = props.layout.revision === 0 && !names.length && !widget.itemLabel && widget.showPreview === true;
  const only = simple && rows.length === 1 && !paging.page && !paging.more ? rows[0] : undefined;
  if (fn.deliverableTypes.some(type => type.id === widget.typeId && type.completedBy === "internal_assignment")
    && only?.outcome?.status === "completed" && only.outcome.completedAt && only.preview?.mediaArtifactId && !query.isError) {
    return <FinishedResult item={only} />;
  }
  return (
    <div className="p-5 sm:p-7">
      <h3 className="text-balance break-words text-lg font-semibold">{widget.title}</h3>
      {query.isError ? (
        <ErrorState error={query.error} onRetry={query.refetch} />
      ) : query.isPending ? (
        <Skeleton aria-busy="true" className="mt-3 h-12" />
      ) : rows.length ? (
        <>
          {widget.description && <p className="mt-1 text-xs text-muted-foreground">{widget.description}</p>}
          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-sm">
              <thead className={simple ? "sr-only" : undefined}>
                <tr className="text-xs text-muted-foreground">
                  <th className="min-w-48 pb-2 text-left">{widget.itemLabel ?? t("workProduct")}</th>
                  {names.map((name, index) => (
                    <th key={index} className="px-2 pb-2 text-right">
                      {name}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((item) => (
                  <tr key={item.id} className="border-t border-border">
                    <th scope="row" className="py-3 pr-4 text-left font-medium">
                      <Link className={simple ? "break-words text-base font-semibold hover:underline" : "hover:underline"} href={resultPath(company.slug, item)}>
                        {item.preview?.title?.trim() || item.title}
                      </Link>
                      {widget.showPreview && <RowPreview item={item} simple={simple} fields={fields} rows={rows} />}
                    </th>
                    <ItemValues item={item} widget={widget} names={names} fields={fields} />
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pagination {...paging} />
        </>
      ) : (
        <p className="mt-3 text-sm text-muted-foreground">{widget.emptyText ?? t("noInventory")}</p>
      )}
    </div>
  );
}

export function DashboardInventory(props: Props) {
  const View = props.widget.view === "cards" ? InventoryCards : InventoryTable;
  return <View key={JSON.stringify([props.fn.id, props.widget.typeId, props.widget.filter, props.widget.pageSize])} {...props} />;
}
