"use client";

import Link from "next/link";
import { Bot, ImageIcon, Mic, MessagesSquare, ShieldCheck } from "lucide-react";
import type { WhatsAppConnection } from "@react-menu/contracts";
import { buttonVariants } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { formatUsd } from "@/lib/assistant-feedback";
import { WhatsAppFeatureCard } from "./whatsapp-feature-card";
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
    <WhatsAppFeatureCard
      id="whatsapp-attendant"
      icon={Bot}
      title="Atendimento automático"
      active={enabled}
      description="Responde quem escreve para o número: se a loja está aberta, horários, o cardápio e o status do pedido. Se o cliente pede uma pessoa, avisa a equipe e para naquela conversa. Sem custo: o cliente escreveu primeiro."
      control={
        <Switch
          checked={enabled}
          aria-label="Ligar o atendimento automático"
          onCheckedChange={(checked) => void save({ storeId, input: { attendantEnabled: checked } })}
        />
      }
      footer={
        <>
          <Link
            href={`/app/stores/${storeId}/conversations`}
            className={buttonVariants({ variant: "outline", size: "sm" })}
          >
            <MessagesSquare /> Ver conversas
          </Link>
          {status && (
            <p className="text-xs text-muted-foreground">
              Até {status.dailyLimit} respostas da IA por dia; depois, respostas prontas até o dia seguinte.
            </p>
          )}
        </>
      }
    >
      {isLoading || !status ? (
        <Skeleton className="h-40 w-full" />
      ) : (
        <>
          <div className="flex flex-col divide-y rounded-xl border">
            <div className="flex items-start justify-between gap-3 p-3">
              <span className="flex flex-col gap-0.5">
                <span className="font-medium">Montar pedidos com IA</span>
                <span className="text-muted-foreground">
                  {status.aiAvailable
                    ? "O cliente pede do jeito dele, em texto ou áudio; a IA monta o pedido e ele confirma no botão. Paga pelo link do pedido."
                    : "Conecte um modelo na aba Assistente para a IA montar os pedidos. Sem ela, o atendimento usa respostas prontas."}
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
          </div>

          <dl className="grid grid-cols-2 gap-3">
            {(
              [
                ["Hoje", status.today],
                ["Este mês", status.month],
              ] as const
            ).map(([label, period]) => (
              <div key={label} className="flex flex-col gap-0.5 rounded-xl bg-muted/50 p-3">
                <dt className="text-xs text-muted-foreground">{label}</dt>
                <dd className="flex flex-col gap-0.5">
                  <span className="flex flex-wrap items-baseline gap-x-1.5">
                    <span className="text-2xl font-semibold tabular-nums">{period.turns}</span>
                    <span className="text-sm text-muted-foreground">
                      {period.turns === 1 ? "resposta" : "respostas"} da IA
                    </span>
                  </span>
                  <span className="text-xs text-muted-foreground tabular-nums">
                    {period.audios} {period.audios === 1 ? "áudio ouvido" : "áudios ouvidos"}
                    {period.cost !== null && ` · ${formatUsd(period.cost)}${period.partial ? "+" : ""}`}
                  </span>
                </dd>
              </div>
            ))}
          </dl>

          <ul className="flex flex-col gap-2 text-muted-foreground">
            <li className="flex gap-2">
              <Mic className="mt-0.5 size-4 shrink-0" />
              {status.transcription
                ? `Áudios ouvidos com a chave ${PROVIDER[status.transcription]} do assistente e respondidos como texto.`
                : "Áudios precisam de uma chave OpenAI ou Google na aba Assistente. Sem ela, o cliente recebe um pedido para escrever."}
            </li>
            <li className="flex gap-2">
              <ImageIcon className="mt-0.5 size-4 shrink-0" />
              <span>
                O cardápio vai em imagens com os itens e preços de agora.{" "}
                <a
                  href={status.menuImageUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="font-medium text-foreground underline-offset-4 hover:underline"
                >
                  Ver a imagem
                </a>
              </span>
            </li>
            <li className="flex gap-2">
              <ShieldCheck className="mt-0.5 size-4 shrink-0" />
              Áudios e fotos dos clientes ficam guardados por 30 dias para a equipe ouvir e ver; depois são apagados.
            </li>
          </ul>
        </>
      )}
    </WhatsAppFeatureCard>
  );
}
