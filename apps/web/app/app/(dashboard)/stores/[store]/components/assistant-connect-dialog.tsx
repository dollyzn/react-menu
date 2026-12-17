"use client";

import { useState } from "react";
import { ExternalLink } from "lucide-react";
import type { AssistantProvider } from "@react-menu/contracts";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { apiErrorText, MODEL_SUGGESTIONS, PROVIDERS } from "@/lib/assistant";
import { useListAssistantModelsMutation } from "@/redux/features/assistant/assistantApi";
import { type Model } from "./assistant-model";

/**
 * Connecting a provider: the key is tested by listing its models before it
 * is saved; the first time, the provider's recommended model joins the chat.
 */
export function ConnectDialog({
  storeId,
  provider,
  connected,
  onClose,
  onConnect,
}: {
  storeId: string;
  provider: AssistantProvider | null;
  connected: boolean;
  onClose: () => void;
  onConnect: (provider: AssistantProvider, key: string, firstModel: Model | null) => Promise<boolean>;
}) {
  const [key, setKey] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [list] = useListAssistantModelsMutation();
  const info = PROVIDERS.find((item) => item.value === provider) ?? PROVIDERS[0];

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!provider) return;
    if (key.trim().length < 10) {
      setError("Cole a chave da API.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const models = await list({ storeId, data: { provider, apiKey: key.trim() } }).unwrap();
      const suggestion = MODEL_SUGGESTIONS[provider][0];
      const listedFirst = models.find((model) => model.id === suggestion?.id) ?? models[0];
      const first: Model | null = listedFirst
        ? {
            provider,
            model: listedFirst.id,
            name: suggestion?.id === listedFirst.id ? (suggestion.name ?? listedFirst.name) : listedFirst.name,
            contextWindow: listedFirst.contextWindow,
          }
        : null;
      if (await onConnect(provider, key.trim(), connected ? null : first)) onClose();
    } catch (failure) {
      setError(apiErrorText(failure));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={provider !== null}
      onOpenChange={(open) => !open && !busy && onClose()}
      onOpenChangeComplete={(open) => {
        if (!open) {
          setKey("");
          setError(null);
        }
      }}
    >
      <DialogContent className="sm:max-w-md">
        <form onSubmit={submit} noValidate>
          <DialogHeader>
            <DialogTitle>{connected ? `Trocar a chave do ${info.label}` : `Conectar ${info.label}`}</DialogTitle>
            <DialogDescription>A chave é testada antes de salvar e fica criptografada; ninguém a vê de novo.</DialogDescription>
          </DialogHeader>
          <DialogBody>
            <Field data-invalid={Boolean(error)}>
              <FieldLabel htmlFor="assistant-key">Chave da API</FieldLabel>
              <Input
                id="assistant-key"
                type="password"
                autoComplete="off"
                value={key}
                onChange={(event) => setKey(event.target.value)}
                disabled={busy}
                aria-invalid={Boolean(error)}
                placeholder={info.keyHint}
              />
              {error ? (
                <FieldError>{error}</FieldError>
              ) : (
                <FieldDescription>
                  <a href={info.keyUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 underline underline-offset-2">
                    Criar uma chave no {info.label} <ExternalLink className="size-3" />
                  </a>
                </FieldDescription>
              )}
            </Field>
          </DialogBody>
          <DialogFooter>
            <Button type="submit" loading={busy}>
              {connected ? "Testar e trocar" : "Testar e conectar"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
