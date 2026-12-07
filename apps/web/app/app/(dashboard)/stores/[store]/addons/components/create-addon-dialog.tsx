"use client";

import { useState } from "react";
import { useCreateAddonMutation } from "@/redux/features/addon/addonApi";
import { toast } from "sonner";

import {
  Dialog,
  DialogTrigger,
  DialogBody,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { KEEP_PHOTO, type PhotoChange } from "@/components/app/photo-field";
import { AddonFields, useAddonForm, type AddonFormValues } from "./addon-form";
import { useSaveAddonPhoto } from "./use-save-addon-photo";
import { CopyPlus } from "lucide-react";
import { getErrorMessage } from "@/utils/get-error-message";

interface CreateAddonDialogProps {
  storeId: string;
}

export function CreateAddonDialog({ storeId }: CreateAddonDialogProps) {
  const [createAddon, { isLoading: isSaving }] = useCreateAddonMutation();
  const [photo, setPhoto] = useState<PhotoChange>(KEEP_PHOTO);
  const photoSaver = useSaveAddonPhoto();

  const form = useAddonForm();
  const { isSubmitting } = form.formState;
  const busy = isSubmitting || isSaving || photoSaver.saving;

  const [open, setOpen] = useState(false);
  /**
   * Created, but its photo failed: the dialog stays open with the photo, and
   * the next "Criar" only retries the photo (never a second add-on).
   */
  const [createdId, setCreatedId] = useState<string | null>(null);

  const handleOpenChange = () => {
    if (busy && open) return;
    setOpen(!open);
  };

  const handleCreateAddon = async (data: AddonFormValues) => {
    try {
      const id = createdId ?? (await createAddon({ storeId, data }).unwrap()).id;
      setCreatedId(id);
      // The photo goes once the add-on has its id; a failure there doesn't undo it.
      const photoError = await photoSaver.save(photo, storeId, id);
      if (photoError) {
        toast.error(`Adicional criado, mas a foto não: ${photoError}. Tente enviar a foto de novo.`);
        return;
      }
      setOpen(false);
    } catch (err: unknown) {
      toast.error(
        getErrorMessage(
          err as { data?: { error?: string }; message?: string },
          "Ocorreu um erro ao criar o addon. Por favor, tente novamente."
        ),
        {
          richColors: true,
          closeButton: true,
        }
      );
    }
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange} onOpenChangeComplete={(next) => {
        if (next) return;
        form.reset();
        setPhoto(KEEP_PHOTO);
        setCreatedId(null);
      }}>
      <DialogTrigger
        render={
          <Button variant="outline">
            <CopyPlus /> Criar adicional
          </Button>
        }
      />
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Criar novo adicional</DialogTitle>
          <DialogDescription>
            Preencha os campos para criar um novo adicional.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={form.handleSubmit(handleCreateAddon)}>
          <DialogBody>
            <AddonFields form={form} photo={{ currentUrl: null, value: photo, onChange: setPhoto }} disabled={busy} />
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
              {busy ? "Salvando..." : createdId ? "Enviar a foto de novo" : "Criar adicional"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
