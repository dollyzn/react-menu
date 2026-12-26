"use client";

import { format, parseISO } from "date-fns";
import { ImageOff, ThumbsDown, ThumbsUp } from "lucide-react";
import type { AssistantFeedbackRow } from "@react-menu/contracts";
import type { ColumnDef, HeaderContext, Row } from "@/components/app/data-table/features";
import { DataTableColumnHeader } from "@/components/app/data-table/data-table-column-header";
import DataTableColumnCell from "@/components/app/data-table/data-table-column-cell";
import { ProviderLogo } from "@/components/app/assistant/provider-logo";
import { ColumnsConfig, DataTable } from "@/components/data-table";
import { useTableQuery } from "@/hooks/use-table-query";
import { FEEDBACK_STATUS, REASON_LABEL } from "@/lib/assistant-feedback";
import { cn } from "@/lib/utils";
import { type AdminListArg, useGetAssistantFeedbackPageQuery } from "@/redux/features/admin/adminAssistantApi";
import type { PaginatedList } from "@/types/paginated-list";
import { modelParts, RATING_LABEL, ratingOptions, reasonOptions, statusOptions } from "../labels";

const header =
  (title: string) =>
  // eslint-disable-next-line react/display-name
  ({ column }: HeaderContext<AssistantFeedbackRow, unknown>) => <DataTableColumnHeader column={column} title={title} />;

export function RatingIcon({ rating, className }: { rating: AssistantFeedbackRow["rating"]; className?: string }) {
  return rating === "up" ? (
    <ThumbsUp className={cn("size-4 fill-success/20 text-success", className)} aria-label={RATING_LABEL.up} />
  ) : (
    <ThumbsDown className={cn("size-4 fill-destructive/15 text-destructive", className)} aria-label={RATING_LABEL.down} />
  );
}

export function StatusPill({ status }: { status: AssistantFeedbackRow["status"] }) {
  return (
    <span className={cn("rounded-full px-2 py-0.5 text-xs font-semibold whitespace-nowrap", FEEDBACK_STATUS[status].tone)}>
      {FEEDBACK_STATUS[status].label}
    </span>
  );
}

/** The question, or why it isn't there anymore. */
function Question({ row }: { row: AssistantFeedbackRow }) {
  if (row.question) return <span className="line-clamp-2 text-sm">{row.question}</span>;
  return (
    <span className="inline-flex items-center gap-1 text-sm text-muted-foreground italic">
      <ImageOff className="size-3.5" aria-hidden /> {row.hasSnapshot ? "Sem texto (só foto)" : "Resposta não guardada mais"}
    </span>
  );
}

const columns: ColumnDef<AssistantFeedbackRow>[] = [
  {
    id: "rating",
    accessorKey: "rating",
    header: header("Avaliação"),
    enableSorting: false,
    cell: ({ row }) => (
      <DataTableColumnCell>
        <RatingIcon rating={row.original.rating} />
      </DataTableColumnCell>
    ),
    meta: { name: "Avaliação" },
  },
  {
    id: "question",
    accessorKey: "question",
    header: header("Pergunta"),
    enableSorting: false,
    cell: ({ row }) => (
      <DataTableColumnCell>
        <span className="block max-w-96">
          <Question row={row.original} />
          {row.original.comment && (
            <span className="mt-0.5 line-clamp-1 block text-xs text-muted-foreground">“{row.original.comment}”</span>
          )}
        </span>
      </DataTableColumnCell>
    ),
    meta: { name: "Pergunta ou comentário" },
  },
  {
    id: "reasons",
    accessorKey: "reasons",
    header: header("Motivos"),
    enableSorting: false,
    cell: ({ row }) => (
      <DataTableColumnCell>
        <span className="flex max-w-56 flex-wrap gap-1">
          {row.original.reasons.map((reason) => (
            <span key={reason} className="rounded-full bg-muted px-2 py-0.5 text-xs whitespace-nowrap">
              {REASON_LABEL[reason]}
            </span>
          ))}
        </span>
      </DataTableColumnCell>
    ),
    meta: { name: "Motivos" },
  },
  {
    id: "store",
    header: header("Loja e pessoa"),
    enableSorting: false,
    cell: ({ row }) => (
      <DataTableColumnCell>
        <span className="block text-sm font-medium">{row.original.store.name}</span>
        <span className="block text-xs text-muted-foreground">
          {row.original.user ? (row.original.user.name ?? row.original.user.email) : "Conta apagada"}
        </span>
      </DataTableColumnCell>
    ),
    meta: { name: "Loja e pessoa" },
  },
  {
    id: "model",
    accessorKey: "model",
    header: header("Modelo"),
    enableSorting: false,
    cell: ({ row }) => {
      if (!row.original.model) return <DataTableColumnCell>—</DataTableColumnCell>;
      const { provider, model } = modelParts(row.original.model);
      return (
        <DataTableColumnCell>
          <span className="inline-flex items-center gap-1.5 text-sm whitespace-nowrap">
            {provider && <ProviderLogo provider={provider} className="size-3.5" />}
            {model}
          </span>
        </DataTableColumnCell>
      );
    },
    meta: { name: "Modelo" },
  },
  {
    id: "status",
    accessorKey: "status",
    header: header("Revisão"),
    enableSorting: false,
    cell: ({ row }) => (
      <DataTableColumnCell>
        <StatusPill status={row.original.status} />
      </DataTableColumnCell>
    ),
    meta: { name: "Revisão" },
  },
  {
    id: "createdAt",
    accessorKey: "createdAt",
    header: header("Quando"),
    cell: ({ row }) => (
      <DataTableColumnCell>
        <span className="tabular-nums whitespace-nowrap">{format(parseISO(row.original.createdAt), "dd/MM/yy HH:mm")}</span>
      </DataTableColumnCell>
    ),
    meta: { name: "Quando" },
  },
];

/**
 * Every rating of every store: search the question or the comment, filter
 * by 👍/👎, review status, reason and model; a row opens the answer.
 */
export function FeedbackTab({ onOpen }: { onOpen: (id: string) => void }) {
  const table = useTableQuery<AssistantFeedbackRow, PaginatedList<AssistantFeedbackRow>, AdminListArg>(
    useGetAssistantFeedbackPageQuery,
    ({ filterParam, sortingParam, paginationParam }) => ({
      filters: filterParam as AdminListArg["filters"],
      sort: sortingParam,
      pagination: paginationParam,
    }),
    { initialSorting: [{ id: "createdAt", desc: true }], initialPagination: { pageIndex: 0, pageSize: 20 } }
  );

  // The models that answered something (the API counts them per option).
  const models = Object.keys(table.facets?.model ?? {}).filter((id) => id !== "null");
  const columnsConfig: ColumnsConfig[] = [
    { key: "question", searchable: true },
    { key: "rating", filterOptions: ratingOptions },
    { key: "status", filterOptions: statusOptions },
    { key: "reasons", title: "Motivos", filterOptions: reasonOptions },
    { key: "model", filterOptions: models.map((id) => ({ value: id, label: modelParts(id).model, keywords: id })) },
  ];

  const renderCard = (row: Row<AssistantFeedbackRow>) => {
    const rating = row.original;
    return (
      <button
        type="button"
        onClick={() => onOpen(rating.id)}
        aria-label={`Avaliação de ${rating.store.name}`}
        className="flex w-full flex-col gap-1.5 rounded-xl border bg-card p-3 text-left transition-colors hover:bg-muted/40"
      >
        <span className="flex items-center gap-2">
          <RatingIcon rating={rating.rating} />
          <span className="truncate text-sm font-medium">{rating.store.name}</span>
          <span className="ml-auto">
            <StatusPill status={rating.status} />
          </span>
        </span>
        <Question row={rating} />
        <span className="text-xs text-muted-foreground tabular-nums">
          {format(parseISO(rating.createdAt), "dd/MM HH:mm")}
          {rating.reasons.length > 0 && ` · ${rating.reasons.map((reason) => REASON_LABEL[reason]).join(", ")}`}
        </span>
      </button>
    );
  };

  return (
    <DataTable<AssistantFeedbackRow>
      maxPageSize={100}
      tableId="admin-assistant-feedback"
      loading={table.loading && table.data.length === 0}
      fetching={table.loading}
      facets={table.facets}
      facetsStale={table.facetsStale}
      data={table.data}
      rowCount={table.rowCount}
      columns={columns}
      columnsConfig={columnsConfig}
      className="bg-card"
      externalPagination={table.pagination}
      onExternalPaginationChange={table.setPagination}
      externalSorting={table.sorting}
      onExternalSortingChange={table.setSorting}
      externalColumnFilters={table.filters}
      onExternalColumnFiltersChange={table.setFilters}
      onRowClick={(row) => onOpen(row.original.id)}
      renderCard={renderCard}
      defaultCardsOnMobile
    />
  );
}
