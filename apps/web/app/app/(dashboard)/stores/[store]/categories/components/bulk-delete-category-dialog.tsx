"use client";

import { useParams } from "next/navigation";
import type { Row } from "@/components/app/data-table/features";
import { BulkDeleteDialog, type RowNoun } from "@/components/app/delete-dialogs";
import { useBulkDeleteCategoriesMutation } from "@/redux/features/category/categoryApi";

export const CATEGORY_NOUN: RowNoun = { one: "a categoria", many: "categorias" };

/** Deleting a category deletes its items: the confirmation says how many. */
export function withItems(items: number) {
  if (items <= 0) return undefined;
  return (
    <>
      {" "}
      junto com <span className="font-bold">{items === 1 ? "1 item" : `${items} itens`}</span>
    </>
  );
}

export function BulkDeleteCategoryDialog({
  rows,
  onDeleted,
}: {
  rows: Row<Category>[];
  /** The ids deleted, to unselect them. */
  onDeleted: (ids: string[]) => void;
}) {
  const { store } = useParams();
  const [bulkDelete] = useBulkDeleteCategoriesMutation();
  const items = rows.reduce((sum, row) => sum + (row.original.itemsCount ?? 0), 0);
  return (
    <BulkDeleteDialog
      count={rows.length}
      firstName={rows[0]?.original.name}
      noun={CATEGORY_NOUN}
      extra={withItems(items)}
      onDelete={() => bulkDelete({ storeId: store as string, ids: rows.map((row) => row.original.id) }).unwrap()}
      onDeleted={onDeleted}
    />
  );
}
