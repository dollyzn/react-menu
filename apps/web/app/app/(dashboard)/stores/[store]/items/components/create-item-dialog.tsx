"use client";

import { useState } from "react";
import { useParams } from "next/navigation";
import { PackagePlus } from "lucide-react";
import { toast } from "sonner";
import { useCreateItemMutation } from "@/redux/features/item/itemApi";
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
import { KEEP_PHOTO, type PhotoChange } from "@/components/app/photo-field";
import { getErrorMessage } from "@/utils/get-error-message";
import { ItemFields, itemPayload, useItemForm, type ItemFormValues } from "./item-form";
import { useSaveItemPhoto } from "./use-save-item-photo";

export function CreateItemDialog() {
  const { store } = useParams();
  const storeId = store as string;
  const [createItem, { isLoading: isSaving }] = useCreateItemMutation();
  const form = useItemForm();
  const [photo, setPhoto] = useState<PhotoChange>(KEEP_PHOTO);
  const photoSaver = useSaveItemPhoto();
  const busy = form.formState.isSubmitting || isSaving || photoSaver.saving;
  const [open, setOpen] = useState(false);

  const handleOpenChange = (next: boolean) => {
    if (busy && !next) return;
    setOpen(next);
  };

  // Empty again once closed (not while it fades out).
  const handleOpenChangeComplete = (next: boolean) => {
    if (next) return;
    form.reset();
    setPhoto(KEEP_PHOTO);
  };

  const handleCreate = async (values: ItemFormValues) => {
    try {
      const item = await createItem({ storeId, ...itemPayload(values) }).unwrap();
      // The photo needs the item's id; the item stays created if it fails.
      const photoError = await photoSaver.save(photo, storeId, item.id);
      if (photoError) {
        toast.error(`Item criado, mas a foto não foi enviada: ${photoError} Abra o item para tentar de novo.`);
      }
      setOpen(false);
    } catch (err: unknown) {
      toast.error(
        getErrorMessage(
          err as { data?: { error?: string }; message?: string },
          "Ocorreu um erro ao criar o item. Por favor, tente novamente."
        ),
        { richColors: true, closeButton: true }
      );
    }
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange} onOpenChangeComplete={handleOpenChangeComplete} modal>
      <DialogTrigger
        render={
          <Button variant="outline">
            <PackagePlus /> Criar item
          </Button>
        }
      />
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Criar novo item</DialogTitle>
          <DialogDescription>Preencha os campos para criar um novo item no cardápio.</DialogDescription>
        </DialogHeader>
        <form onSubmit={form.handleSubmit(handleCreate)}>
          <DialogBody>
            <ItemFields
              form={form}
              storeId={storeId}
              open={open}
              photo={{ currentUrl: null, value: photo, onChange: setPhoto }}
              disabled={busy}
            />
          </DialogBody>
          <DialogFooter>
            <Button
              type="reset"
              variant="outline"
              disabled={busy || (!form.formState.isDirty && photo.kind === "keep")}
              onClick={() => {
                form.reset();
                setPhoto(KEEP_PHOTO);
              }}
            >
              Limpar
            </Button>
            <Button type="submit" loading={busy}>
              {busy ? "Criando..." : "Criar item"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
