"use client";

import * as React from "react";
import { Row } from "@/components/app/data-table/features";
import { useParams } from "next/navigation";
import { toast } from "sonner";
import { getErrorMessage } from "@/utils/get-error-message";
import { useUpdateAddonByStoreIdMutation } from "@/redux/features/addon/addonApi";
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
import { KEEP_PHOTO, type PhotoChange } from "@/components/app/photo-field";
import { AddonFields, addonFormValues, useAddonForm, type AddonFormValues } from "./addon-form";
import { useSaveAddonPhoto } from "./use-save-addon-photo";

interface UpdateAddonDialogProps {
  open: boolean;
  onOpenChange(open: boolean): void;
  row: Row<Addon>;
}

export function UpdateAddonDialog({
  open,
  onOpenChange,
  row,
}: UpdateAddonDialogProps) {
  const { store } = useParams();
  const storeId = store as string;
  const [updateAddon, { isLoading: isSaving }] = useUpdateAddonByStoreIdMutation();
  const [photo, setPhoto] = React.useState<PhotoChange>(KEEP_PHOTO);
  const photoSaver = useSaveAddonPhoto();

  const form = useAddonForm(addonFormValues(row.original));
  const busy = form.formState.isSubmitting || isSaving || photoSaver.saving;

  const handleOpenChange = (nextOpen: boolean) => {
    if (busy && open && !nextOpen) return;
    onOpenChange(nextOpen);
  };

  // Back to the saved values once closed (not while it fades out).
  const handleOpenChangeComplete = (nextOpen: boolean) => {
    if (nextOpen) return;
    form.reset(addonFormValues(row.original));
    setPhoto(KEEP_PHOTO);
  };

  const onSubmit = async (data: AddonFormValues) => {
    try {
      if (form.formState.isDirty) {
        await updateAddon({
          storeId,
          addonId: row.original.id,
          data,
        }).unwrap();
      }
      const photoError = await photoSaver.save(photo, storeId, row.original.id);
      if (photoError) {
        // The rest was saved: stay open so the photo can be tried again.
        toast.error(`Adicional salvo, mas a foto não: ${photoError}`);
        return;
      }
      handleOpenChange(false);
    } catch (err: unknown) {
      toast.error(
        getErrorMessage(err, `Erro ao atualizar adicional ${row.original.name}.`),
        { richColors: true, closeButton: true }
      );
    }
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange} onOpenChangeComplete={handleOpenChangeComplete}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Editar adicional</DialogTitle>
          <DialogDescription>Atualize os dados do adicional.</DialogDescription>
        </DialogHeader>

        <form onSubmit={form.handleSubmit(onSubmit)}>
          <DialogBody>
            <AddonFields
              form={form}
              photo={{ currentUrl: row.original.photoUrl ?? null, value: photo, onChange: setPhoto }}
              disabled={busy}
            />
          </DialogBody>
          <DialogFooter>
            <Button type="button" variant="outline" disabled={busy} onClick={() => handleOpenChange(false)}>
              Cancelar
            </Button>
            <Button type="submit" loading={busy} disabled={!form.formState.isDirty && photo.kind === "keep"}>
              {busy ? "Salvando..." : "Salvar"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
