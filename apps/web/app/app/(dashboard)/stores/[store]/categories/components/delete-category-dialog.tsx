"use client";

import { useParams } from "next/navigation";
import type { Row } from "@/components/app/data-table/features";
import { DeleteRowDialog } from "@/components/app/delete-dialogs";
import { useDeleteCategoryMutation } from "@/redux/features/category/categoryApi";
import { CATEGORY_NOUN, withItems } from "./bulk-delete-category-dialog";

export function DeleteCategoryDialog({
  open,
  onOpenChange,
  row,
}: {
  open: boolean;
  onOpenChange(open: boolean): void;
  row: Row<Category>;
}) {
  const { store } = useParams();
  const [deleteCategory] = useDeleteCategoryMutation();
  return (
    <DeleteRowDialog
      open={open}
      onOpenChange={onOpenChange}
      noun={CATEGORY_NOUN}
      name={row.original.name}
      extra={withItems(row.original.itemsCount ?? 0)}
      onDelete={() => deleteCategory({ storeId: store as string, categoryId: row.original.id }).unwrap()}
    />
  );
}
