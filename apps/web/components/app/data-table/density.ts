import type { DensityOption } from "./types";

type CellButtonSize = "xs" | "sm" | "default" | "lg";

const CELL_BUTTON_SIZE: Record<DensityOption, CellButtonSize> = {
  spacious: "lg",
  comfortable: "default",
  default: "default",
  compact: "sm",
  "ultra-compact": "xs",
};

/**
 * Size for buttons inside table cells (e.g. "6 Itens"), following the row
 * density the user picked. Cells read it from `table.options.meta.density`.
 */
export function cellButtonSize(density: DensityOption | undefined): CellButtonSize {
  return CELL_BUTTON_SIZE[density ?? "default"];
}

/** Row padding and type size at each density. */
export const ROW_DENSITY: Record<DensityOption, string> = {
  spacious: "[&>td]:py-4 [&>td]:text-base",
  comfortable: "[&>td]:py-3",
  default: "[&>td]:py-2",
  compact: "[&>td]:py-1 [&>td]:text-sm",
  "ultra-compact": "[&>td]:py-0 [&>td]:text-xs",
};

/**
 * Placeholder rows as tall as real ones at each density (real cells hold
 * two lines or a button), so nothing jumps when the rows arrive.
 */
export const SKELETON_ROW_HEIGHT: Record<DensityOption, string> = {
  spacious: "[&>td]:h-15",
  comfortable: "[&>td]:h-14",
  default: "[&>td]:h-12",
  compact: "[&>td]:h-10",
  "ultra-compact": "[&>td]:h-8",
};
