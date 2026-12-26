"use client";

import { useState } from "react";
import { Plus, RotateCw } from "lucide-react";
import type { AssistantModelOption, AssistantProvider } from "@react-menu/contracts";
import { OptionList } from "@/components/app/option-list";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Spinner } from "@/components/ui/spinner";
import { apiErrorText, MODEL_SUGGESTIONS } from "@/lib/assistant";
import { formatTokens } from "@/lib/assistant-feedback";
import type { ListOption, ListOptionGroup } from "@/lib/option-search";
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

  const groupOf = (provider: AssistantProvider): ListOptionGroup => {
    const account = listed[provider];
    const models = account && !("error" in account) ? account : [];
    const recommended = MODEL_SUGGESTIONS[provider].filter((item) => !taken.has(`${provider}:${item.id}`));
    const asking = loading.includes(provider);
    const others = asking
      ? []
      : models.filter((item) => !taken.has(`${provider}:${item.id}`) && !recommended.some((r) => r.id === item.id));
    const option = (id: string, text: string, detail: React.ReactNode, model: Model): ListOption => ({
      id: `${provider}:${id}`,
      text: `${text} ${providerLabel(provider)}`,
      onSelect: () => pick(model),
      content: (
        <>
          <ProviderMark provider={provider} className="size-7" />
          <span className="flex min-w-0 flex-col">
            <span className="truncate">{model.name}</span>
            {detail}
          </span>
        </>
      ),
    });
    return {
      id: provider,
      heading: providerLabel(provider),
      options: [
        ...recommended.map((item) =>
          option(
            item.id,
            `${item.name ?? ""} ${item.id} ${item.note}`,
            <span className="text-xs text-muted-foreground">Recomendado · {item.note}</span>,
            {
              provider,
              model: item.id,
              name: item.name ?? item.id,
              contextWindow: models.find((model) => model.id === item.id)?.contextWindow ?? null,
            }
          )
        ),
        ...others.map((item) =>
          option(
            item.id,
            `${item.name} ${item.id}`,
            <span className="truncate font-mono text-xs text-muted-foreground">
              {item.id}
              {item.contextWindow ? ` · ${formatTokens(item.contextWindow)}` : ""}
            </span>,
            { provider, model: item.id, name: item.name, contextWindow: item.contextWindow }
          )
        ),
      ],
      note: asking ? (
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
      ) : undefined,
    };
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
        <OptionList
          label="Modelos"
          searchPlaceholder="Buscar modelo…"
          empty="Nenhum modelo com esse nome."
          className="max-h-80"
          groups={connected.map(groupOf)}
        />
      </PopoverContent>
    </Popover>
  );
}
