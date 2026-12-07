"use client";

import { useParams } from "next/navigation";
import type { Row } from "@/components/app/data-table/features";
import { DeleteRowDialog } from "@/components/app/delete-dialogs";
import { useDeleteItemByStoreIdMutation } from "@/redux/features/item/itemApi";
import { ITEM_NOUN } from "./bulk-delete-item-dialog";

export function DeleteItemDialog({
  open,
  onOpenChange,
  row,
}: {
  open: boolean;
  onOpenChange(open: boolean): void;
  row: Row<Item>;
}) {
  const { store } = useParams();
  const [deleteItem] = useDeleteItemByStoreIdMutation();
  return (
    <DeleteRowDialog
      open={open}
      onOpenChange={onOpenChange}
      noun={ITEM_NOUN}
      name={row.original.name}
      onDelete={() => deleteItem({ storeId: store as string, itemId: row.original.id }).unwrap()}
    />
  );
}
