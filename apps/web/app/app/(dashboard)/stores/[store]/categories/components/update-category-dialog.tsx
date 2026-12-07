"use client";

import { useParams } from "next/navigation";
import { toast } from "sonner";
import type { Row } from "@/components/app/data-table/features";
import { useUpdateCategoryMutation } from "@/redux/features/category/categoryApi";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { getErrorMessage } from "@/utils/get-error-message";
import { CategoryFields, useCategoryForm, type CategoryFormValues } from "./category-form";

interface UpdateCategoryDialogProps {
  open: boolean;
  onOpenChange(open: boolean): void;
  row: Row<Category>;
}

export function UpdateCategoryDialog({ open, onOpenChange, row }: UpdateCategoryDialogProps) {
  const { store } = useParams();
  const storeId = store as string;
  const [updateCategory, { isLoading: isSaving }] = useUpdateCategoryMutation();
  const form = useCategoryForm({
    name: row.original.name,
    description: row.original.description ?? "",
    requiresPreparation: row.original.requiresPreparation,
  });
  const busy = form.formState.isSubmitting || isSaving;

  const handleOpenChange = (next: boolean) => {
    if (busy && !next) return;
    onOpenChange(next);
  };

  const handleUpdate = async (data: CategoryFormValues) => {
    try {
      await updateCategory({ storeId, categoryId: row.original.id, data }).unwrap();
      onOpenChange(false);
    } catch (err: unknown) {
      toast.error(
        getErrorMessage(
          err as { data?: { error?: string }; message?: string },
          `Ocorreu um erro ao editar a categoria ${row.original.name}. Por favor, tente novamente.`
        ),
        { richColors: true, closeButton: true }
      );
    }
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange} onOpenChangeComplete={(next) => !next && form.reset()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Editar categoria</DialogTitle>
          <DialogDescription>Atualize as informações da categoria.</DialogDescription>
        </DialogHeader>
        <form onSubmit={form.handleSubmit(handleUpdate)}>
          <DialogBody>
            <CategoryFields form={form} disabled={busy} />
          </DialogBody>
          <DialogFooter>
            <Button
              type="reset"
              variant="outline"
              disabled={busy || !form.formState.isDirty}
              onClick={() => form.reset()}
            >
              Limpar
            </Button>
            <Button type="submit" loading={busy}>
              {busy ? "Salvando..." : "Editar Categoria"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
