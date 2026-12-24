import type { RowData } from "@tanstack/react-table";
import type { FacetCounts } from "@react-menu/contracts";
import type { ColumnDef } from "./features";
import type { ColumnsConfig, FilterGroup, FilterOption } from "./types";

/** Each option of a filter with its count, when the API sent counts for that filter. */
export function withCounts(configs: ColumnsConfig[] | undefined, facets: FacetCounts | undefined, stale: boolean) {
  if (!configs || !facets) return configs;
  const count = (key: string) => (option: FilterOption) => ({
    ...option,
    quantity: facets[key]?.[String(option.value)] ?? 0,
    quantityStale: stale,
  });
  return configs.map((config) => {
    // The API keys counts by its filter name: "category.name" goes as "category_name".
    const key = facets[config.key] ? config.key : config.key.replaceAll(".", "_");
    if (!config.filterOptions || !facets[key]) return config;
    const counted = count(key);
    const filterOptions = config.grouped
      ? (config.filterOptions as FilterGroup[]).map((group) => ({ ...group, options: group.options.map(counted) }))
      : (config.filterOptions as FilterOption[]).map(counted);
    return { ...config, filterOptions };
  });
}

/**
 * Leaf columns with the ids TanStack gives them (`id`, else the accessorKey
 * with "." as "_", else a string header), group columns flattened.
 */
export function leafColumns<TData extends RowData>(
  defs: ColumnDef<TData>[]
): { id: string; meta?: { isFilterOnly?: boolean } }[] {
  return defs.flatMap((def) => {
    const group = (def as { columns?: ColumnDef<TData>[] }).columns;
    if (group?.length) return leafColumns(group);
    const accessorKey = (def as { accessorKey?: unknown }).accessorKey;
    const header = (def as { header?: unknown }).header;
    const id =
      def.id ??
      (accessorKey !== undefined ? String(accessorKey).replaceAll(".", "_") : typeof header === "string" ? header : "");
    return [{ id, meta: def.meta as { isFilterOnly?: boolean } | undefined }];
  });
}

/** A column drawn in the table (filter-only columns exist only for filtering). */
export const isShown = (meta: unknown) => !(meta as { isFilterOnly?: boolean } | undefined)?.isFilterOnly;
