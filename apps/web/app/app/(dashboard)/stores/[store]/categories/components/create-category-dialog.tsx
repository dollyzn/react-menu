"use client";

import { useState } from "react";
import { FolderPlus } from "lucide-react";
import { toast } from "sonner";
import { useCreateCategoryMutation } from "@/redux/features/category/categoryApi";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { getErrorMessage } from "@/utils/get-error-message";
import { CategoryFields, useCategoryForm, type CategoryFormValues } from "./category-form";

export function CreateCategoryDialog({ storeId }: { storeId: string }) {
  const [createCategory, { isLoading: isSaving }] = useCreateCategoryMutation();
  const form = useCategoryForm();
  const busy = form.formState.isSubmitting || isSaving;
  const [open, setOpen] = useState(false);

  const handleOpenChange = (next: boolean) => {
    if (busy && !next) return;
    setOpen(next);
  };

  const handleCreate = async (data: CategoryFormValues) => {
    try {
      await createCategory({ storeId, data }).unwrap();
      setOpen(false);
    } catch (err: unknown) {
      toast.error(
        getErrorMessage(
          err as { data?: { error?: string }; message?: string },
          "Ocorreu um erro ao criar a categoria. Por favor, tente novamente."
        ),
        { richColors: true, closeButton: true }
      );
    }
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange} onOpenChangeComplete={(next) => !next && form.reset()}>
      <DialogTrigger
        render={
          <Button variant="outline">
            <FolderPlus /> Criar categoria
          </Button>
        }
      />
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Criar nova categoria</DialogTitle>
          <DialogDescription>Preencha os campos para criar uma nova categoria.</DialogDescription>
        </DialogHeader>
        <form onSubmit={form.handleSubmit(handleCreate)}>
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
              {busy ? "Criando..." : "Criar Categoria"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
