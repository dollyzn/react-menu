"use client";

import { useState } from "react";
import { Check, CircleDollarSign, KeyRound, MoreHorizontal, Sparkles, Star, Trash2, Unplug } from "lucide-react";
import { toast } from "sonner";
import type { AssistantProvider } from "@react-menu/contracts";
import { useLastValue } from "@/hooks/use-last-value";
import { AlertDialogDestructive } from "@/components/app/alert-dialog-destructive";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemMedia, ItemTitle } from "@/components/ui/item";
import { Progress } from "@/components/ui/progress";
import { Separator } from "@/components/ui/separator";
import { PROVIDERS } from "@/lib/assistant";
import { formatTokens } from "@/lib/assistant-feedback";
import {
  useGetAssistantCostsQuery,
  useGetAssistantStatusQuery,
  useUpdateAssistantSettingsMutation,
} from "@/redux/features/assistant/assistantApi";
import { AddModel } from "./assistant-add-model";
import { ConnectDialog } from "./assistant-connect-dialog";
import { CostSection, PriceDialog } from "./assistant-costs";
import { type Model, idOf, priceLine, ProviderMark, providerLabel } from "./assistant-model";

/**
 * The store assistant (managers): the providers the store connected with its
 * own keys (Claude, ChatGPT, Gemini; encrypted like the Mercado Pago
 * credentials, never shown again), the models offered in the chat with the
 * default one, and today's usage. Every change saves at once.
 */
export function AssistantSettingsCard({ store }: { store: Store }) {
  const [save, { isLoading }] = useUpdateAssistantSettingsMutation();
  const status = useGetAssistantStatusQuery(store.id);
  const costs = useGetAssistantCostsQuery(store.id);
  const [pricing, setPricing] = useState<Model | null>(null);
  const [connecting, setConnecting] = useState<AssistantProvider | null>(null);
  const [disconnecting, setDisconnecting] = useState<AssistantProvider | null>(null);
  const shownDisconnecting = useLastValue(disconnecting);
  const models: Model[] = store.assistantModels ?? [];
  const priceOf = (model: Model) => costs.data?.prices.find((price) => price.id === idOf(model));
  const connected = store.assistantProviders ?? [];

  const update = async (data: Parameters<typeof save>[0]["data"], done: string) => {
    try {
      await save({ storeId: store.id, data }).unwrap();
      toast.success(done);
      return true;
    } catch {
      // baseApi shows the API's answer.
      return false;
    }
  };

  const setModels = (next: Model[], defaultModel = store.assistantDefaultModel, done = "Modelos atualizados") =>
    update({ models: next, defaultModel }, done);

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center gap-2">
          <Sparkles className="size-5 text-primary" /> Assistente
          <Badge variant={store.assistantEnabled ? "default" : "secondary"}>{store.assistantEnabled ? "Ligado" : "Desligado"}</Badge>
        </CardTitle>
        <CardDescription>
          Um assistente no painel (Ctrl + J) que responde sobre vendas, estoque, pedidos e fiado, e altera preços,
          pausa itens, abre e fecha a loja ou lança estoque depois que você aprova. Usa as contas da loja nos
          provedores conectados: o custo das mensagens vai para elas.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-6">
        <section className="flex flex-col gap-3">
          <div className="flex flex-col gap-0.5">
            <h3 className="text-sm font-medium">Provedores</h3>
            <p className="text-xs text-muted-foreground">Conecte com a chave da API da conta da loja. Pode usar mais de um.</p>
          </div>
          <ItemGroup className="gap-2">
            {PROVIDERS.map((provider) => {
              const on = connected.includes(provider.value);
              const count = models.filter((model) => model.provider === provider.value).length;
              return (
                <Item key={provider.value} variant="outline" size="sm">
                  <ItemMedia>
                    <ProviderMark provider={provider.value} />
                  </ItemMedia>
                  <ItemContent>
                    <ItemTitle>
                      {provider.label}
                      {on && (
                        <Badge variant="outline" className="text-success">
                          <Check /> Conectado
                        </Badge>
                      )}
                    </ItemTitle>
                    <ItemDescription>
                      {on ? (count ? `${count} ${count === 1 ? "modelo" : "modelos"} no chat` : "Nenhum modelo no chat ainda") : "Sem chave"}
                    </ItemDescription>
                  </ItemContent>
                  <ItemActions>
                    {on ? (
                      <DropdownMenu>
                        <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" aria-label={`Opções de ${provider.label}`} />}>
                          <MoreHorizontal />
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <DropdownMenuItem onClick={() => setConnecting(provider.value)}>
                            <KeyRound /> Trocar a chave
                          </DropdownMenuItem>
                          <DropdownMenuSeparator />
                          <DropdownMenuItem variant="destructive" onClick={() => setDisconnecting(provider.value)}>
                            <Unplug /> Desconectar
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    ) : (
                      <Button size="sm" variant="outline" onClick={() => setConnecting(provider.value)}>
                        Conectar
                      </Button>
                    )}
                  </ItemActions>
                </Item>
              );
            })}
          </ItemGroup>
        </section>

        <Separator />

        <section className="flex flex-col gap-3">
          <div className="flex flex-wrap items-end justify-between gap-2">
            <div className="flex flex-col gap-0.5">
              <h3 className="text-sm font-medium">Modelos no chat</h3>
              <p className="text-xs text-muted-foreground">
                Quem usa o assistente escolhe entre estes; a conversa começa no padrão.
              </p>
            </div>
            <AddModel
              storeId={store.id}
              connected={connected}
              chosen={models}
              disabled={isLoading || connected.length === 0}
              onAdd={(model) =>
                setModels([...models, model], store.assistantDefaultModel ?? idOf(model), `${model.name} adicionado`)
              }
            />
          </div>
          {models.length === 0 ? (
            <p className="rounded-lg border border-dashed px-3 py-6 text-center text-sm text-muted-foreground">
              {connected.length ? "Adicione um modelo para ligar o assistente." : "Conecte um provedor para escolher os modelos."}
            </p>
          ) : (
            <ItemGroup className="gap-2">
              {models.map((model) => {
                const isDefault = idOf(model) === store.assistantDefaultModel;
                return (
                  <Item key={idOf(model)} variant="outline" size="sm">
                    <ItemMedia>
                      <ProviderMark provider={model.provider} />
                    </ItemMedia>
                    <ItemContent className="min-w-0">
                      <ItemTitle>
                        {model.name}
                        {isDefault && <Badge>Padrão</Badge>}
                      </ItemTitle>
                      <ItemDescription className="truncate font-mono text-xs">
                        {model.model}
                        {model.contextWindow ? ` · ${formatTokens(model.contextWindow)} tokens de contexto` : ""}
                      </ItemDescription>
                      <ItemDescription className="truncate text-xs">
                        {priceLine(priceOf(model)?.pricing)}
                        {priceOf(model)?.custom && " (seu preço)"}
                      </ItemDescription>
                    </ItemContent>
                    <ItemActions>
                      <DropdownMenu>
                        <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" aria-label={`Opções de ${model.name}`} disabled={isLoading} />}>
                          <MoreHorizontal />
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <DropdownMenuItem
                            disabled={isDefault}
                            onClick={() => void setModels(models, idOf(model), `${model.name} é o padrão`)}
                          >
                            <Star /> Usar como padrão
                          </DropdownMenuItem>
                          <DropdownMenuItem onClick={() => setPricing(model)}>
                            <CircleDollarSign /> Ajustar o preço
                          </DropdownMenuItem>
                          <DropdownMenuSeparator />
                          <DropdownMenuItem
                            variant="destructive"
                            onClick={() =>
                              void setModels(
                                models.filter((item) => idOf(item) !== idOf(model)),
                                isDefault ? null : store.assistantDefaultModel,
                                `${model.name} removido`
                              )
                            }
                          >
                            <Trash2 /> Tirar do chat
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </ItemActions>
                  </Item>
                );
              })}
            </ItemGroup>
          )}
        </section>

        {status.data && (
          <>
            <Separator />
            <section className="flex flex-col gap-3">
              <h3 className="text-sm font-medium">Uso de hoje</h3>
              <div className="flex flex-col gap-1.5">
                <div className="flex justify-between text-sm">
                  <span>Mensagens</span>
                  <span className="text-muted-foreground tabular-nums">
                    {status.data.usage.used} / {status.data.usage.limit}
                  </span>
                </div>
                <Progress
                  value={Math.min(100, (status.data.usage.used / Math.max(status.data.usage.limit, 1)) * 100)}
                  aria-label="Mensagens usadas hoje"
                />
              </div>
              {status.data.usage.tokens && (
                <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  {[
                    ["Entrada", status.data.usage.tokens.input],
                    ["Do cache", status.data.usage.tokens.cachedInput],
                    ["Saída", status.data.usage.tokens.output],
                    ["Raciocínio", status.data.usage.tokens.reasoning],
                  ].map(([label, value]) => (
                    <div key={label} className="flex flex-col rounded-lg bg-muted/50 px-3 py-2">
                      <dt className="text-xs text-muted-foreground">{label}</dt>
                      <dd className="text-base font-semibold tabular-nums">{formatTokens(Number(value))}</dd>
                    </div>
                  ))}
                </dl>
              )}
              <p className="text-xs text-muted-foreground">Tokens de todos os modelos. O limite de mensagens volta a zero amanhã.</p>
            </section>
          </>
        )}
        {costs.data && (costs.data.month.models.length > 0 || models.length > 0) && (
          <>
            <Separator />
            <CostSection today={costs.data.today} month={costs.data.month} names={new Map(models.map((model) => [idOf(model), model]))} />
          </>
        )}
      </CardContent>

      <PriceDialog
        model={pricing}
        current={pricing ? (priceOf(pricing) ?? null) : null}
        busy={isLoading}
        onClose={() => setPricing(null)}
        onSave={async (next) => {
          if (!pricing) return;
          const ok = await setModels(
            models.map((model) => (idOf(model) === idOf(pricing) ? { ...model, pricing: next } : model)),
            store.assistantDefaultModel,
            next ? `Preço de ${pricing.name} salvo` : `${pricing.name} volta ao preço de tabela`
          );
          if (ok) setPricing(null);
        }}
      />

      <ConnectDialog
        storeId={store.id}
        provider={connecting}
        connected={connecting ? connected.includes(connecting) : false}
        onClose={() => setConnecting(null)}
        onConnect={async (provider, key, firstModel) => {
          const next = firstModel && !models.length ? [firstModel] : models;
          return await update(
            { keys: { [provider]: key }, models: next, defaultModel: store.assistantDefaultModel ?? (firstModel ? idOf(firstModel) : null) },
            `${providerLabel(provider)} conectado`
          );
        }}
      />
      <AlertDialogDestructive
        open={disconnecting !== null}
        onOpenChange={(open) => !open && setDisconnecting(null)}
        title={shownDisconnecting ? `Desconectar ${providerLabel(shownDisconnecting)}?` : ""}
        description="A chave é apagada e os modelos dele saem do chat."
        confirmLabel="Desconectar"
        icon={<Unplug />}
        loading={isLoading}
        onConfirm={async () => {
          if (!disconnecting) return;
          if (await update({ keys: { [disconnecting]: null } }, `${providerLabel(disconnecting)} desconectado`)) {
            setDisconnecting(null);
          }
        }}
      />
    </Card>
  );
}
