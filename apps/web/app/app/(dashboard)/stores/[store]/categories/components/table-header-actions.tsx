"use client";

import { Table } from "@/components/app/data-table/features";

import { unselectIds } from "@/components/app/delete-dialogs";
import { BulkDeleteCategoryDialog } from "./bulk-delete-category-dialog";

interface HeaderActionsProps {
  table: Table<Category>;
}

export function HeaderActions({ table }: HeaderActionsProps) {
  return (
    <BulkDeleteCategoryDialog
      rows={table.getSelectedRowModel().rows}
      onDeleted={(ids) => unselectIds(table, ids)}
    />
  );
}
