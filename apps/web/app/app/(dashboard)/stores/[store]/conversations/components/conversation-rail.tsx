"use client";

import { UserRound } from "lucide-react";
import { PipoGlyph } from "@/components/app/assistant/pipo-glyph";
import { Toggle } from "@/components/ui/toggle";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

export type ConversationPanel = "contact" | "copilot";

const RAIL: { value: ConversationPanel; label: string; hint: string }[] = [
  { value: "contact", label: "Dados do contato", hint: "Contato, números na loja e pedidos" },
  { value: "copilot", label: "Pipo", hint: "Resumo da conversa e sugestões de resposta" },
];

/**
 * The floating rail at the conversation's edge (like a help desk's): opens
 * the contact or Pipo beside the chat; the open one again closes it.
 */
export function ConversationRail({
  panel,
  onPanel,
  className,
}: {
  panel: ConversationPanel | null;
  onPanel: (panel: ConversationPanel | null) => void;
  className?: string;
}) {
  return (
    <TooltipProvider delay={300}>
      <div
        role="toolbar"
        aria-label="Painéis da conversa"
        aria-orientation="vertical"
        className={cn(
          "flex flex-col gap-1 rounded-full border bg-background/85 p-1 shadow-lg ring-1 ring-black/5 backdrop-blur-md dark:ring-white/5",
          className
        )}
      >
        {RAIL.map((item) => {
          const on = panel === item.value;
          return (
            <Tooltip key={item.value}>
              <TooltipTrigger
                render={
                  <Toggle
                    pressed={on}
                    onPressedChange={(pressed) => onPanel(pressed ? item.value : null)}
                    aria-label={item.label}
                    className={cn(
                      "group/pipo size-9 rounded-full",
                      on && "bg-primary text-primary-foreground hover:bg-primary/90 hover:text-primary-foreground aria-pressed:bg-primary"
                    )}
                  />
                }
              >
                {item.value === "contact" ? <UserRound /> : <PipoGlyph />}
              </TooltipTrigger>
              <TooltipContent side="left" className="flex-col items-start gap-0.5">
                <span className="font-medium">{item.label}</span>
                <span className="text-xs opacity-80">{item.hint}</span>
              </TooltipContent>
            </Tooltip>
          );
        })}
      </div>
    </TooltipProvider>
  );
}
