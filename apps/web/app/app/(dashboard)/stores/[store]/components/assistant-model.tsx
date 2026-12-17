"use client";

import type { AssistantModelChoice, AssistantModelPricing, AssistantProvider } from "@react-menu/contracts";
import { PROVIDERS } from "@/lib/assistant";
import { formatUsd } from "@/lib/assistant-feedback";
import { cn } from "@/lib/utils";
import { ProviderLogo } from "@/components/app/assistant/provider-logo";

export type Model = Omit<AssistantModelChoice, "id">;

export const idOf = (model: Model) => `${model.provider}:${model.model}`;
export const priceLine = (pricing: AssistantModelPricing | null | undefined) =>
  pricing ? `${formatUsd(pricing.input)} entrada · ${formatUsd(pricing.output)} saída por 1M tokens` : "Sem preço: defina para estimar o custo";

/** The provider's logo on a tile (never shrinks next to long model names). */
export function ProviderMark({ provider, className }: { provider: AssistantProvider; className?: string }) {
  return (
    <span className={cn("flex size-8 shrink-0 items-center justify-center rounded-lg border bg-background", className)}>
      <ProviderLogo provider={provider} className="size-[55%]" />
    </span>
  );
}

export const providerLabel = (provider: AssistantProvider) => PROVIDERS.find((item) => item.value === provider)!.label;
