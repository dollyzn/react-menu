"use client";

import { useEffect, useRef, useState } from "react";
import { Camera, ImageIcon, Upload } from "lucide-react";
import { toast } from "sonner";
import Image from "@/components/app/image";
import { Button } from "@/components/ui/button";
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
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { compressImage, ImageCompressError } from "@/lib/image-compress";
import { cn } from "@/lib/utils";
import { useUpdateStoreImagesMutation } from "@/redux/features/store/storeApi";
import { useAppDispatch, useAppSelector } from "@/redux/hooks";
import { setUser } from "@/redux/slices/auth";
import { getErrorMessage } from "@/utils/get-error-message";

type Kind = "banner" | "photo";

const KINDS = {
  banner: {
    title: "Alterar banner",
    description: "A imagem larga no topo do cardápio. Ela é reduzida antes de enviar.",
    label: "Imagem do banner",
    // The menu's hero is at most ~1200px wide; ×1.33 for sharp screens.
    compress: { maxSide: 1600 },
    preview: "aspect-[3/1] w-full",
    failed: "Não foi possível trocar o banner.",
    saved: "Banner atualizado",
  },
  photo: {
    title: "Alterar logo",
    description: "A logo aparece num quadrado no cardápio, no painel e no ícone do app, inteira.",
    label: "Imagem da logo",
    // Never cropped: a wide wordmark is drawn whole inside the square (icons up to 512px).
    compress: { maxSide: 512 },
    preview: "mx-auto aspect-square w-40",
    failed: "Não foi possível trocar a logo.",
    saved: "Logo atualizada",
  },
} as const;

type Picked = { blob: Blob; url: string };

/**
 * The store's banner or logo: the picked image is shrunk in the browser
 * (`compressImage`; the logo is never cropped), shown as it will be sent, and saved with
 * `PATCH /stores/:id/images`; the session's copy of the store follows
 * (the sidebar shows the logo).
 */
export function StoreImageDialog({ storeId, kind }: { storeId: string; kind: Kind }) {
  const text = KINDS[kind];
  const dispatch = useAppDispatch();
  const user = useAppSelector((state) => state.auth.user);
  const [updateImages, { isLoading: saving }] = useUpdateStoreImagesMutation();
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<Picked | null>(null);
  const [preparing, setPreparing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const busy = saving || preparing;
  const inputId = `store-${kind}-upload`;

  // The preview's object URL goes with it.
  useEffect(() => {
    if (!picked) return;
    return () => URL.revokeObjectURL(picked.url);
  }, [picked]);

  const pick = async (file: File | undefined) => {
    setError(null);
    if (!file) return;
    setPreparing(true);
    try {
      const blob = await compressImage(file, text.compress);
      setPicked({ blob, url: URL.createObjectURL(blob) });
    } catch (failure) {
      setError(failure instanceof ImageCompressError ? failure.message : text.failed);
      if (input.current) input.current.value = "";
    } finally {
      setPreparing(false);
    }
  };

  const save = async () => {
    if (!picked) {
      setError("Escolha uma imagem.");
      return;
    }
    try {
      const saved = await updateImages({ id: storeId, [kind]: picked.blob }).unwrap();
      if (user) {
        dispatch(
          setUser({ ...user, stores: user.stores.map((store) => (store.id === saved.id ? { ...store, ...saved } : store)) })
        );
      }
      setOpen(false);
      toast.success(text.saved);
    } catch (failure) {
      toast.error(getErrorMessage(failure, text.failed));
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => (busy && !next ? undefined : setOpen(next))}
      onOpenChangeComplete={(next) => {
        if (next) return;
        setPicked(null);
        setError(null);
      }}
    >
      <DialogTrigger
        render={
          kind === "banner" ? (
            <Button variant="secondary" size="sm" className="absolute top-3 right-3">
              <Camera data-icon="inline-start" />
              Alterar banner
            </Button>
          ) : (
            <Button variant="secondary" size="icon-sm" aria-label="Alterar logo" className="absolute -right-2 -bottom-2">
              <Upload />
            </Button>
          )
        }
      />
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{text.title}</DialogTitle>
          <DialogDescription>{text.description}</DialogDescription>
        </DialogHeader>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <DialogBody>
            <div className="flex flex-col gap-4">
              <div
                className={cn(
                  "relative flex items-center justify-center overflow-hidden rounded-lg border bg-muted text-muted-foreground",
                  text.preview
                )}
              >
                {preparing ? (
                  <Spinner />
                ) : picked ? (
                  <Image
                    src={picked.url}
                    alt="Prévia da nova imagem"
                    fill
                    unoptimized
                    sizes="(min-width: 640px) 28rem, 100vw"
                    className={kind === "banner" ? "object-cover" : "object-contain"}
                  />
                ) : (
                  <ImageIcon strokeWidth={1} className="size-10" />
                )}
              </div>
              <Field data-invalid={Boolean(error)}>
                <FieldLabel htmlFor={inputId}>{text.label}</FieldLabel>
                <Input
                  ref={input}
                  id={inputId}
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  aria-invalid={Boolean(error)}
                  disabled={busy}
                  onChange={(event) => void pick(event.target.files?.[0])}
                />
                <FieldDescription>JPG, PNG ou WebP, até 20 MB.</FieldDescription>
                {error && <FieldError>{error}</FieldError>}
              </Field>
            </div>
          </DialogBody>
          <DialogFooter>
            <Button type="submit" loading={saving} disabled={!picked || preparing}>
              Salvar
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
