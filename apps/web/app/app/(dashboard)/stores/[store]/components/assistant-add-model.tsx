"use client";

import { useState } from "react";
import { Plus, RotateCw } from "lucide-react";
import type { AssistantModelOption, AssistantProvider } from "@react-menu/contracts";
import { Button } from "@/components/ui/button";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Spinner } from "@/components/ui/spinner";
import { apiErrorText, MODEL_SUGGESTIONS } from "@/lib/assistant";
import { formatTokens } from "@/lib/assistant-feedback";
import { useListAssistantModelsMutation } from "@/redux/features/assistant/assistantApi";
import { type Model, idOf, ProviderMark, providerLabel } from "./assistant-model";

/**
 * Adding a model (Model Selector pattern, searchable): per connected
 * provider, the recommended ones and every model its key can use.
 */
export function AddModel({
  storeId,
  connected,
  chosen,
  disabled,
  onAdd,
}: {
  storeId: string;
  connected: AssistantProvider[];
  chosen: Model[];
  disabled?: boolean;
  onAdd: (model: Model) => void;
}) {
  const [open, setOpen] = useState(false);
  const [list] = useListAssistantModelsMutation();
  const [listed, setListed] = useState<Partial<Record<AssistantProvider, AssistantModelOption[] | { error: string }>>>({});
  const [loading, setLoading] = useState<AssistantProvider[]>([]);
  const taken = new Set(chosen.map(idOf));

  const ask = async (provider: AssistantProvider) => {
    setLoading((value) => [...value, provider]);
    try {
      const models = await list({ storeId, data: { provider } }).unwrap();
      setListed((value) => ({ ...value, [provider]: models }));
    } catch (error) {
      setListed((value) => ({ ...value, [provider]: { error: apiErrorText(error) } }));
    } finally {
      setLoading((value) => value.filter((item) => item !== provider));
    }
  };

  const pick = (model: Model) => {
    onAdd(model);
    setOpen(false);
  };

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) for (const provider of connected) if (!listed[provider]) void ask(provider);
      }}
    >
      <PopoverTrigger render={<Button size="sm" variant="outline" disabled={disabled} />}>
        <Plus data-icon="inline-start" />
        Adicionar modelo
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 p-0">
        <Command>
          <CommandInput placeholder="Buscar modelo…" />
          <CommandList className="max-h-80">
            <CommandEmpty>Nenhum modelo com esse nome.</CommandEmpty>
            {connected.map((provider) => {
              const account = listed[provider];
              const recommended = MODEL_SUGGESTIONS[provider].filter((item) => !taken.has(`${provider}:${item.id}`));
              const fromAccount =
                account && !("error" in account)
                  ? account.filter(
                      (item) => !taken.has(`${provider}:${item.id}`) && !recommended.some((r) => r.id === item.id)
                    )
                  : [];
              const windowOf = (id: string) =>
                account && !("error" in account) ? (account.find((item) => item.id === id)?.contextWindow ?? null) : null;
              return (
                <CommandGroup key={provider} heading={providerLabel(provider)}>
                  {recommended.map((item) => (
                    <CommandItem
                      key={item.id}
                      value={`${provider} ${item.id} ${item.note}`}
                      onSelect={() =>
                        pick({ provider, model: item.id, name: item.name ?? item.id, contextWindow: windowOf(item.id) })
                      }
                    >
                      <ProviderMark provider={provider} className="size-7" />
                      <span className="flex min-w-0 flex-col">
                        <span className="truncate">{item.name ?? item.id}</span>
                        <span className="text-xs text-muted-foreground">Recomendado · {item.note}</span>
                      </span>
                    </CommandItem>
                  ))}
                  {loading.includes(provider) ? (
                    <p className="flex items-center gap-2 px-2 py-2 text-xs text-muted-foreground">
                      <Spinner /> Perguntando ao provedor…
                    </p>
                  ) : account && "error" in account ? (
                    <div className="flex flex-col items-start gap-1 px-2 py-2 text-xs text-destructive">
                      {account.error}
                      <Button type="button" variant="ghost" size="xs" onClick={() => void ask(provider)}>
                        <RotateCw data-icon="inline-start" /> Tentar de novo
                      </Button>
                    </div>
                  ) : (
                    fromAccount.map((item) => (
                      <CommandItem
                        key={item.id}
                        value={`${provider} ${item.id} ${item.name}`}
                        onSelect={() => pick({ provider, model: item.id, name: item.name, contextWindow: item.contextWindow })}
                      >
                        <ProviderMark provider={provider} className="size-7" />
                        <span className="flex min-w-0 flex-col">
                          <span className="truncate">{item.name}</span>
                          <span className="truncate font-mono text-xs text-muted-foreground">
                            {item.id}
                            {item.contextWindow ? ` · ${formatTokens(item.contextWindow)}` : ""}
                          </span>
                        </span>
                      </CommandItem>
                    ))
                  )}
                </CommandGroup>
              );
            })}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
