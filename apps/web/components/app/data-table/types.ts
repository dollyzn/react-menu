import type { ReactTable, RowData } from "@tanstack/react-table";
import type { DataTableFeatures, VisibilityState } from "./features";

export interface FilterOption {
  label: string;
  value: string;
  /** Also found by these words, not shown (a model by its provider). */
  keywords?: string;
  quantity?: number;
  /** The count is from other filters: the new one is loading (shown dimmed). */
  quantityStale?: boolean;
  defaultOption?: boolean;
  icon?: React.ComponentType<{ className?: string }>;
  iconClassName?: string;
}

export interface FilterGroup {
  group: string;
  options: FilterOption[];
}

export interface ColumnsConfig {
  key: string;
  type?: "select" | "date-range";
  title?: string;
  searchable?: boolean;
  loading?: boolean;
  filterOptions?: FilterOption[] | FilterGroup[];
  grouped?: boolean;
}

export type DensityOption =
  | "comfortable"
  | "default"
  | "compact"
  | "spacious"
  | "ultra-compact";

export type ViewMode = "table" | "cards";

/** The table the DataTable builds: its `state` is reactive (Table v9). */
export type DataTableInstance<TData extends RowData> = ReactTable<DataTableFeatures, TData>;

export interface DefaultVisibility {
  [breakpoint: number]: VisibilityState;
}
