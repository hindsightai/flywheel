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
} from "@hindsight-os/shared";
import { Button, Skeleton } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { useCompany } from "@/components/company-context";
import { ErrorState } from "@/components/error-state";
import { teamHref, workProductHref } from "@/components/nav-items";
import { useWorkProducts, type WorkProductFilters } from "@/lib/api/work-products";
import { progressQuery } from "@/lib/api/business-functions";
import { matchesSeries } from "@/lib/dashboard-series";
import { formatCalendarMonthDay, formatCalendarDay, formatMeasureValue } from "@/lib/format";
import { usePreviewMedia } from "@/components/work-products/sent-out-card";
import { DeliverableMedia } from "./deliverable-media";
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

function useInventoryPage({ fn, widget }: Props) {
  const company = useCompany();
  const [page, setPage] = useState(0);
  const preview = widget.view === "cards" && widget.previewOnly;
  const filters = {
    ...filtersFor(widget, fn),
    limit: widget.pageSize + (preview ? 0 : 1),
    offset: preview ? undefined : page * widget.pageSize,
    order: preview ? ("dashboard" as const) : undefined,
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

function RowPreview({ item }: { item: WorkProductListItem }) {
  const company = useCompany();
  const media = usePreviewMedia(company.id, item.preview);
  const excerpt = summaryOf(item.preview?.text ?? "") || item.preview?.text;
  return (
    <div className="mt-1 space-y-1 text-xs font-normal text-muted-foreground">
      {media && <DeliverableMedia artifact={media} autoPlayable={false} className="h-20 max-w-32" />}
      {excerpt && <p className="line-clamp-2">{excerpt}</p>}
      {item.stage && <p><DeliveryStatus item={item} fallback={item.stage.name} /></p>}
    </div>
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
  return (
    <div className="p-5 sm:p-7">
      <h3 className="text-lg font-semibold">{widget.title}</h3>
      {query.isError ? (
        <ErrorState error={query.error} onRetry={query.refetch} />
      ) : query.isPending ? (
        <Skeleton aria-busy="true" className="mt-3 h-12" />
      ) : rows.length ? (
        <>
          {widget.description && <p className="mt-1 text-xs text-muted-foreground">{widget.description}</p>}
          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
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
                      <Link className="hover:underline" href={workProductHref(company.slug, item.id)}>
                        {item.title}
                      </Link>
                      {widget.showPreview && <RowPreview item={item} />}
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
