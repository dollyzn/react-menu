"use client";

import { useParams } from "next/navigation";
import type { Row } from "@/components/app/data-table/features";
import { DeleteRowDialog } from "@/components/app/delete-dialogs";
import { useDeleteAddonByStoreIdMutation } from "@/redux/features/addon/addonApi";
import { ADDON_NOUN } from "./bulk-delete-addon-dialog";

export function DeleteAddonDialog({
  open,
  onOpenChange,
  row,
}: {
  open: boolean;
  onOpenChange(open: boolean): void;
  row: Row<Addon>;
}) {
  const { store } = useParams();
  const [deleteAddon] = useDeleteAddonByStoreIdMutation();
  return (
    <DeleteRowDialog
      open={open}
      onOpenChange={onOpenChange}
      noun={ADDON_NOUN}
      name={row.original.name}
      onDelete={() => deleteAddon({ storeId: store as string, addonId: row.original.id }).unwrap()}
    />
  );
}
