"use client";

import { useRef, useState, type ReactNode } from "react";
import { Trash2 } from "lucide-react";
import { toast } from "sonner";
import type { BulkDeleteResult } from "@/types/request";
import type { RowSelectionState } from "@/components/app/data-table/features";
import { AlertDialogDestructive } from "@/components/app/alert-dialog-destructive";
import { Button } from "@/components/ui/button";
import { getErrorMessage } from "@/utils/get-error-message";

const TOAST = { richColors: true, closeButton: true } as const;

/** How a screen names its rows: "o item" / "itens", "a categoria" / "categorias". */
export type RowNoun = { one: string; many: string };

/** "Isso excluirá o item **Pastel**. Esta ação não pode ser desfeita." */
function deleteSentence(target: ReactNode, extra?: ReactNode) {
  return (
    <>
      Isso excluirá {target}
      {extra}. Esta ação não pode ser desfeita.
    </>
  );
}

/**
 * "Excluir" from a row's menu: confirms, deletes, closes. Controlled by the
 * row's actions (a dialog opened from a menu item, see the web AGENTS.md).
 */
export function DeleteRowDialog({
  open,
  onOpenChange,
  noun,
  name,
  extra,
  onDelete,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  noun: RowNoun;
  name: string;
  /** Said after the name ("junto com seus 3 itens"). */
  extra?: ReactNode;
  onDelete: () => Promise<unknown>;
}) {
  const [busy, setBusy] = useState(false);

  const handleOpenChange = (next: boolean) => {
    if (busy && !next) return;
    onOpenChange(next);
  };

  const handleDelete = async () => {
    setBusy(true);
    try {
      await onDelete();
      onOpenChange(false);
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, `Ocorreu um erro ao excluir ${noun.one} ${name}.`), TOAST);
    } finally {
      setBusy(false);
    }
  };

  return (
    <AlertDialogDestructive
      title="Tem certeza?"
      description={deleteSentence(
        <>
          {noun.one} <span className="font-bold">{name}</span>
        </>,
        extra
      )}
      open={open}
      onOpenChange={handleOpenChange}
      loading={busy}
      onConfirm={handleDelete}
    />
  );
}

/**
 * The table's "Excluir selecionados": an icon button that confirms and
 * deletes the selected rows. Rows that couldn't go (in use) are told in a
 * toast and stay selected, to try again; the deleted ones are unselected
 * once the dialog has closed (its text never changes while it fades out).
 */
export function BulkDeleteDialog({
  count,
  firstName,
  noun,
  extra,
  onDelete,
  onDeleted,
}: {
  count: number;
  /** The one row's name, when only one is selected. */
  firstName?: string;
  noun: RowNoun;
  extra?: ReactNode;
  onDelete: () => Promise<BulkDeleteResult<{ id: string | number }>>;
  /** The ids deleted (as strings), to unselect them. */
  onDeleted: (ids: string[]) => void;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const deleted = useRef<string[]>([]);
  // Taken when confirmed: while it fades out the list may already have
  // refetched without the rows.
  const [frozen, setFrozen] = useState<{ count: number; firstName?: string; extra?: ReactNode } | null>(null);
  const shown = frozen ?? { count, firstName, extra };

  const handleOpenChange = (next: boolean) => {
    if (busy && !next) return;
    setOpen(next);
  };

  const handleDelete = async () => {
    setBusy(true);
    try {
      const result = await onDelete();
      deleted.current = result.deleted.map((row) => String(row.id));
      setFrozen({ count, firstName, extra });
      setOpen(false);
      if (result.failed.length) {
        toast.error(
          `Não foi possível excluir ${result.failed.length} de ${count}. Tente de novo.`,
          TOAST
        );
      }
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, "Ocorreu um erro ao excluir a seleção. Tente de novo."), TOAST);
    } finally {
      setBusy(false);
    }
  };

  return (
    <AlertDialogDestructive
      title="Tem certeza?"
      description={
        shown.count > 1
          ? deleteSentence(
              <span className="font-bold">
                {shown.count} {noun.many}
              </span>,
              shown.extra
            )
          : deleteSentence(
              <>
                {noun.one} <span className="font-bold">{shown.firstName}</span>
              </>,
              shown.extra
            )
      }
      open={open}
      onOpenChange={handleOpenChange}
      onOpenChangeComplete={(next) => {
        if (next) return;
        setFrozen(null);
        if (!deleted.current.length) return;
        onDeleted(deleted.current);
        deleted.current = [];
      }}
      loading={busy}
      onConfirm={handleDelete}
    >
      <Button size="icon" className="size-8" variant="ghost" aria-label="Excluir selecionados" disabled={!count}>
        <Trash2 />
      </Button>
    </AlertDialogDestructive>
  );
}

/**
 * Takes the deleted ids out of a table's selection (the ones that failed
 * stay selected). By id, in the table's state: the rows may be gone already.
 */
export function unselectIds(
  table: { setRowSelection: (updater: (old: RowSelectionState) => RowSelectionState) => void },
  ids: string[]
) {
  table.setRowSelection((old) => Object.fromEntries(Object.entries(old).filter(([id]) => !ids.includes(id))));
}
