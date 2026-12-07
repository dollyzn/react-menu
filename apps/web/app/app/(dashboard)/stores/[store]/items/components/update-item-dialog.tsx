"use client";

import { useMemo, useState } from "react";
import { useParams } from "next/navigation";
import { toast } from "sonner";
import type { Row } from "@/components/app/data-table/features";
import { useGetAddonsByItemIdQuery } from "@/redux/features/addon/addonApi";
import { useUpdateItemMutation } from "@/redux/features/item/itemApi";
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
import { Spinner } from "@/components/ui/spinner";
import { KEEP_PHOTO, type PhotoChange } from "@/components/app/photo-field";
import { getErrorMessage } from "@/utils/get-error-message";
import { ItemFields, itemFormValues, itemPayload, useItemForm, type ItemFormValues } from "./item-form";
import { useSaveItemPhoto } from "./use-save-item-photo";

interface UpdateItemDialogProps {
  open: boolean;
  onOpenChange(open: boolean): void;
  row: Row<Item>;
}

export function UpdateItemDialog({ open, onOpenChange, row }: UpdateItemDialogProps) {
  const { store } = useParams();
  const storeId = store as string;
  const item = row.original;
  const { data: itemAddons, isFetching: itemAddonsLoading } = useGetAddonsByItemIdQuery(
    { storeId, itemId: item.id },
    { skip: !open }
  );
  const [updateItem, { isLoading: isSaving }] = useUpdateItemMutation();
  const saved = useMemo(
    () => itemFormValues(item, (itemAddons ?? []).map((addon) => addon.id)),
    [item, itemAddons]
  );
  const form = useItemForm(saved);
  const [photo, setPhoto] = useState<PhotoChange>(KEEP_PHOTO);
  const photoSaver = useSaveItemPhoto();
  const busy = form.formState.isSubmitting || isSaving || photoSaver.saving;

  const handleOpenChange = (next: boolean) => {
    if (busy && !next) return;
    onOpenChange(next);
  };

  // Back to the saved values once closed (not while it fades out).
  const handleOpenChangeComplete = (next: boolean) => {
    if (next) return;
    form.reset(saved);
    setPhoto(KEEP_PHOTO);
  };

  const handleUpdate = async (values: ItemFormValues) => {
    try {
      const { categoryId, data } = itemPayload(values);
      const { addonIds, optionGroupIds, ...fields } = data;
      // The lists go only when touched: a list read short never detaches what the item has.
      const { dirtyFields } = form.formState;
      await updateItem({
        storeId,
        itemId: item.id,
        data: {
          ...fields,
          categoryId,
          ...(dirtyFields.addonIds ? { addonIds } : {}),
          ...(dirtyFields.optionGroupIds ? { optionGroupIds } : {}),
        },
      }).unwrap();
      const photoError = await photoSaver.save(photo, storeId, item.id);
      if (photoError) {
        // The rest was saved: stay open so the photo can be tried again.
        toast.error(`Item salvo, mas a foto não: ${photoError}`);
        return;
      }
      onOpenChange(false);
    } catch (err: unknown) {
      toast.error(
        getErrorMessage(
          err as { data?: { error?: string }; message?: string },
          `Ocorreu um erro ao editar o item ${item.name}. Por favor, tente novamente.`
        ),
        { richColors: true, closeButton: true }
      );
    }
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange} onOpenChangeComplete={handleOpenChangeComplete}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Editar item</DialogTitle>
          <DialogDescription>Atualize as informações do item no cardápio.</DialogDescription>
        </DialogHeader>
        <form onSubmit={form.handleSubmit(handleUpdate)}>
          <DialogBody className="flex flex-col gap-4">
            {itemAddonsLoading && (
              <div className="flex items-center gap-2 text-sm text-muted-foreground">
                <Spinner />
                Carregando adicionais do item…
              </div>
            )}
            <ItemFields
              form={form}
              storeId={storeId}
              open={open}
              photo={{ currentUrl: item.photoUrl ?? null, value: photo, onChange: setPhoto }}
              disabled={busy}
            />
          </DialogBody>
          <DialogFooter>
            <Button
              type="reset"
              variant="outline"
              disabled={busy || itemAddonsLoading || (!form.formState.isDirty && photo.kind === "keep")}
              onClick={() => {
                form.reset(saved);
                setPhoto(KEEP_PHOTO);
              }}
            >
              Desfazer alterações
            </Button>
            <Button type="submit" loading={busy} disabled={itemAddonsLoading}>
              {busy ? "Salvando..." : "Salvar"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
