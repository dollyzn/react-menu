"use client";

import { Table } from "@/components/app/data-table/features";
import { useParams } from "next/navigation";
import { BulkEditDialog } from "@/components/app/bulk-edit/bulk-edit-dialog";
import { useBulkUpdateItemsByStoreIdMutation } from "@/redux/features/item/itemApi";
import { unselectIds } from "@/components/app/delete-dialogs";
import { BulkDeleteItemDialog } from "./bulk-delete-item-dialog";

interface HeaderActionsProps {
  table: Table<Item>;
}

export function HeaderActions({ table }: HeaderActionsProps) {
  const { store } = useParams();
  const [bulkUpdate] = useBulkUpdateItemsByStoreIdMutation();
  const rows = table.getSelectedRowModel().rows;

  return (
    <div className="flex items-center">
      <BulkEditDialog
        rows={rows.map((row) => row.original)}
        noun={{ singular: "item", plural: "itens" }}
        onApply={(changes) => bulkUpdate({ storeId: store as string, changes }).unwrap()}
        onDone={() => table.resetRowSelection()}
      />
      <BulkDeleteItemDialog rows={rows} onDeleted={(ids) => unselectIds(table, ids)} />
    </div>
  );
}
