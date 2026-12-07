"use client";

import { useParams } from "next/navigation";
import type { Row } from "@/components/app/data-table/features";
import { BulkDeleteDialog, unselectDeleted, type RowNoun } from "@/components/app/delete-dialogs";
import { useBulkDeleteAddonsByStoreIdMutation } from "@/redux/features/addon/addonApi";

export const ADDON_NOUN: RowNoun = { one: "o adicional", many: "adicionais" };

export function BulkDeleteAddonDialog({ rows }: { rows: Row<Addon>[] }) {
  const { store } = useParams();
  const [bulkDelete] = useBulkDeleteAddonsByStoreIdMutation();
  return (
    <BulkDeleteDialog
      count={rows.length}
      firstName={rows[0]?.original.name}
      noun={ADDON_NOUN}
      onDelete={() => bulkDelete({ storeId: store as string, ids: rows.map((row) => row.original.id) }).unwrap()}
      onDeleted={(ids) => unselectDeleted(rows, ids)}
    />
  );
}
