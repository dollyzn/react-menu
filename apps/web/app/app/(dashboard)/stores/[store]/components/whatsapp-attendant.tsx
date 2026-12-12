"use client";

import Link from "next/link";
import { Bot, ImageIcon, Mic, MessagesSquare } from "lucide-react";
import type { WhatsAppConnection } from "@react-menu/contracts";
import { buttonVariants } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { formatUsd } from "@/lib/assistant-feedback";
import { useGetWhatsAppAttendantQuery, useUpdateWhatsAppSettingsMutation } from "@/redux/features/whatsapp/whatsappApi";

/** The Select's value for "the store's default model" (the API takes null). */
const DEFAULT = "default";

const PROVIDER: Record<string, string> = { openai: "OpenAI", google: "Google", fake: "teste" };

/**
 * The attendant that answers the customers who write to the store's number
 * (ADR 0030): by rules, or with the AI (the store's assistant model)
 * building the order the customer confirms by button.
 */
export function WhatsAppAttendantSection({
  storeId,
  account,
}: {
  storeId: string;
  account: NonNullable<WhatsAppConnection["account"]>;
}) {
  const [save] = useUpdateWhatsAppSettingsMutation();
  const { data: status, isLoading } = useGetWhatsAppAttendantQuery(storeId);
  const { enabled, ai, model } = account.attendant;
  const modelItems = [
    {
      value: DEFAULT,
      label: `Padrão da loja${status?.defaultModel ? ` (${status.models.find((m) => m.id === status.defaultModel)?.name ?? ""})` : ""}`,
    },
    ...(status?.models ?? []).map((choice) => ({ value: choice.id, label: choice.name })),
  ];

  return (
    <section aria-labelledby="whatsapp-attendant" className="flex min-w-0 flex-col gap-3">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 id="whatsapp-attendant" className="font-semibold">
            Atendimento automático
          </h3>
          <p className="text-sm text-muted-foreground">
            Responde quem escreve para o número: se a loja está aberta, horários, o link do cardápio e o status do
            pedido. Quando o cliente pede uma pessoa, avisa a equipe e para naquela conversa. As respostas são
            gratuitas (o cliente escreveu primeiro).
          </p>
        </div>
        <Switch
          checked={enabled}
          aria-label="Ligar o atendimento automático"
          onCheckedChange={(checked) => void save({ storeId, input: { attendantEnabled: checked } })}
        />
      </div>

      {isLoading || !status ? (
        <Skeleton className="h-24 w-full" />
      ) : (
        <div className="flex flex-col divide-y rounded-2xl border text-sm">
          <div className="flex items-start justify-between gap-3 p-3">
            <span className="flex gap-2">
              <Bot className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
              <span className="flex flex-col gap-0.5">
                <span className="font-medium">Montar pedidos com IA</span>
                <span className="text-muted-foreground">
                  {status.aiAvailable
                    ? "O cliente pede do jeito dele (texto ou áudio), a IA monta o pedido e ele confirma no botão. O pagamento é pelo link do pedido. Usa o modelo e a chave do assistente da loja."
                    : "Conecte um modelo na aba Assistente para a IA montar os pedidos. Sem ela, o atendimento usa respostas prontas."}
                </span>
              </span>
            </span>
            <Switch
              checked={ai && status.aiAvailable}
              disabled={!enabled || !status.aiAvailable}
              aria-label="Montar pedidos com IA"
              onCheckedChange={(checked) => void save({ storeId, input: { attendantAi: checked } })}
            />
          </div>

          {ai && status.aiAvailable && status.models.length > 1 && (
            <div className="flex flex-wrap items-center justify-between gap-3 p-3">
              <label htmlFor="attendant-model" className="font-medium">
                Modelo do atendimento
              </label>
              <Select
                items={modelItems}
                value={model ?? DEFAULT}
                onValueChange={(value) =>
                  void save({ storeId, input: { attendantModel: value === DEFAULT ? null : String(value) } })
                }
                disabled={!enabled}
              >
                <SelectTrigger id="attendant-model" className="w-64 max-w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {modelItems.map((item) => (
                    <SelectItem key={item.value} value={item.value}>
                      {item.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}

          <p className="flex gap-2 p-3 text-muted-foreground">
            <Mic className="mt-0.5 size-4 shrink-0" />
            {status.transcription
              ? `Áudios: ouvidos com a chave ${PROVIDER[status.transcription]} do assistente e respondidos como texto. Áudios e fotos dos clientes ficam guardados por 30 dias para a equipe ouvir e ver; depois são apagados.`
              : "Áudios: precisam de uma chave OpenAI ou Google na aba Assistente. Sem ela, o cliente recebe um pedido para escrever."}
          </p>

          <p className="flex gap-2 p-3 text-muted-foreground">
            <ImageIcon className="mt-0.5 size-4 shrink-0" />
            <span>
              Cardápio: vai como uma imagem com os itens e preços de agora, feita a partir do cardápio da loja.{" "}
              <a
                href={status.menuImageUrl}
                target="_blank"
                rel="noreferrer"
                className="font-medium text-foreground underline-offset-4 hover:underline"
              >
                Ver a imagem
              </a>
            </span>
          </p>

          <dl className="grid grid-cols-2 gap-3 p-3">
            {(
              [
                ["Hoje", status.today],
                ["Este mês", status.month],
              ] as const
            ).map(([label, period]) => (
              <div key={label} className="flex flex-col gap-0.5">
                <dt className="text-xs text-muted-foreground">{label}</dt>
                <dd className="tabular-nums">
                  {period.turns} {period.turns === 1 ? "resposta" : "respostas"} da IA · {period.audios}{" "}
                  {period.audios === 1 ? "áudio" : "áudios"}
                  {period.cost !== null && ` · ${formatUsd(period.cost)}${period.partial ? "+" : ""}`}
                </dd>
              </div>
            ))}
            <p className="col-span-2 text-xs text-muted-foreground">
              Até {status.dailyLimit} respostas da IA por dia; depois disso, respostas prontas até o dia seguinte.
            </p>
          </dl>
        </div>
      )}

      <Link
        href={`/app/stores/${storeId}/conversations`}
        className={buttonVariants({ variant: "outline", size: "sm", className: "self-start" })}
      >
        <MessagesSquare /> Ver conversas
      </Link>
    </section>
  );
}
