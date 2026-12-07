"use client";

import { useParams } from "next/navigation";
import type { Row } from "@/components/app/data-table/features";
import { BulkDeleteDialog, type RowNoun } from "@/components/app/delete-dialogs";
import { useBulkDeleteItemsByStoreIdMutation } from "@/redux/features/item/itemApi";

export const ITEM_NOUN: RowNoun = { one: "o item", many: "itens" };

export function BulkDeleteItemDialog({
  rows,
  onDeleted,
}: {
  rows: Row<Item>[];
  /** The ids deleted, to unselect them. */
  onDeleted: (ids: string[]) => void;
}) {
  const { store } = useParams();
  const [bulkDelete] = useBulkDeleteItemsByStoreIdMutation();
  return (
    <BulkDeleteDialog
      count={rows.length}
      firstName={rows[0]?.original.name}
      noun={ITEM_NOUN}
      onDelete={() => bulkDelete({ storeId: store as string, ids: rows.map((row) => row.original.id) }).unwrap()}
      onDeleted={onDeleted}
    />
  );
}
