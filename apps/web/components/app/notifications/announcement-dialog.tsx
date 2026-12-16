"use client";

import { Controller, useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { toast } from "sonner";
import { Megaphone } from "lucide-react";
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
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  useGetAnnouncementAudienceQuery,
  useSendAnnouncementMutation,
} from "@/redux/features/notification/notificationApi";
import { useLastValue } from "@/hooks/use-last-value";
import { releaseIdempotencyKey, stableIdempotencyKey } from "@/lib/idempotency";
import { getErrorMessage } from "@/utils/get-error-message";
import { cn } from "@/lib/utils";
import { NOTIFICATION_CATEGORIES } from "./categories";

const KEY_SCOPE = "announcement";
const TITLE_MAX = 80;
const BODY_MAX = 300;

// Same rules as the API's announcementValidator: a link inside the app only.
const schema = z.object({
  title: z.string().trim().min(3, "No mínimo 3 caracteres.").max(TITLE_MAX, `No máximo ${TITLE_MAX} caracteres.`),
  body: z.string().trim().min(3, "No mínimo 3 caracteres.").max(BODY_MAX, `No máximo ${BODY_MAX} caracteres.`),
  url: z
    .string()
    .trim()
    .max(255, "No máximo 255 caracteres.")
    .refine((value) => value === "" || /^\/(?![/\\])\S*$/.test(value), "Use um caminho do painel, como /app/settings."),
});

type Values = z.infer<typeof schema>;
const EMPTY: Values = { title: "", body: "", url: "" };

/** Super users: a "Sistema" notice to every active member of every store (bell, plus push/e-mail by preference). */
export function AnnouncementDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const form = useForm<Values>({ resolver: zodResolver(schema), defaultValues: EMPTY });
  const [send, { isLoading }] = useSendAnnouncementMutation();
  const audience = useGetAnnouncementAudienceQuery(undefined, { skip: !open });
  const [title, body] = useWatch({ control: form.control, name: ["title", "body"] });
  // Kept while the dialog animates closed (the query is skipped then).
  const recipients = useLastValue(audience.data?.recipients);
  const busy = isLoading || form.formState.isSubmitting;

  const handleOpenChange = (next: boolean) => {
    if (busy && !next) return;
    onOpenChange(next);
  };

  const submit = async (values: Values) => {
    try {
      const input = { title: values.title, body: values.body, ...(values.url && { url: values.url }) };
      // Sent again after a lost answer, the same notice must not go out twice.
      const result = await send({ input, idempotencyKey: stableIdempotencyKey(KEY_SCOPE, input) }).unwrap();
      releaseIdempotencyKey(KEY_SCOPE);
      toast.success(`Aviso enviado para ${peopleLabel(result.recipients)}.`);
      onOpenChange(false);
    } catch (error) {
      toast.error(getErrorMessage(error as { data?: { error?: string } }, "Não foi possível enviar o aviso."), {
        richColors: true,
      });
    }
  };

  const Icon = NOTIFICATION_CATEGORIES.system.icon;

  return (
    <Dialog open={open} onOpenChange={handleOpenChange} onOpenChangeComplete={(next) => !next && form.reset(EMPTY)}>
      <DialogContent>
        <form onSubmit={form.handleSubmit(submit)}>
          <DialogHeader>
            <DialogTitle>Enviar aviso</DialogTitle>
            <DialogDescription>
              Chega no sino de todas as pessoas com acesso a alguma loja, e por push ou e-mail para quem deixou ligado.
            </DialogDescription>
          </DialogHeader>
          <DialogBody>
            <FieldGroup>
              <Controller
                name="title"
                control={form.control}
                render={({ field, fieldState }) => (
                  <Field data-invalid={fieldState.invalid}>
                    <FieldLabel htmlFor="announcement-title">Título</FieldLabel>
                    <Input
                      {...field}
                      id="announcement-title"
                      autoComplete="off"
                      maxLength={TITLE_MAX}
                      disabled={busy}
                      aria-invalid={fieldState.invalid}
                      placeholder="Ex: Novidade no painel"
                    />
                    {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
                  </Field>
                )}
              />
              <Controller
                name="body"
                control={form.control}
                render={({ field, fieldState }) => (
                  <Field data-invalid={fieldState.invalid}>
                    <FieldLabel htmlFor="announcement-body">Texto</FieldLabel>
                    <Textarea
                      {...field}
                      id="announcement-body"
                      rows={4}
                      maxLength={BODY_MAX}
                      disabled={busy}
                      aria-invalid={fieldState.invalid}
                      placeholder="O que mudou e o que a equipe precisa saber."
                    />
                    <FieldDescription>
                      {field.value.length}/{BODY_MAX}
                    </FieldDescription>
                    {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
                  </Field>
                )}
              />
              <Controller
                name="url"
                control={form.control}
                render={({ field, fieldState }) => (
                  <Field data-invalid={fieldState.invalid}>
                    <FieldLabel htmlFor="announcement-url">Link no painel (opcional)</FieldLabel>
                    <Input
                      {...field}
                      id="announcement-url"
                      autoComplete="off"
                      disabled={busy}
                      aria-invalid={fieldState.invalid}
                      placeholder="/app/settings"
                    />
                    <FieldDescription>Para onde a notificação leva quando tocada.</FieldDescription>
                    {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
                  </Field>
                )}
              />

              <div className="flex flex-col gap-2">
                <span className="text-xs font-medium text-muted-foreground">Como vai aparecer</span>
                <div className="flex items-start gap-3 rounded-xl border bg-muted/30 p-2.5">
                  <span
                    className={cn(
                      "mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-xl",
                      NOTIFICATION_CATEGORIES.system.tile
                    )}
                  >
                    <Icon className="size-4" />
                  </span>
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="text-sm leading-snug font-semibold break-words">{title.trim() || "Título do aviso"}</span>
                    <span className="line-clamp-2 text-xs break-words text-muted-foreground">
                      {body.trim() || "O texto aparece aqui."}
                    </span>
                  </span>
                </div>
              </div>
            </FieldGroup>
          </DialogBody>
          <DialogFooter>
            <Button type="button" variant="outline" disabled={busy} onClick={() => handleOpenChange(false)}>
              Cancelar
            </Button>
            <Button type="submit" loading={busy} disabled={audience.isLoading || recipients === 0}>
              <Megaphone />
              {recipients === undefined ? "Enviar aviso" : `Enviar para ${peopleLabel(recipients)}`}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function peopleLabel(count: number) {
  return `${count} ${count === 1 ? "pessoa" : "pessoas"}`;
}
