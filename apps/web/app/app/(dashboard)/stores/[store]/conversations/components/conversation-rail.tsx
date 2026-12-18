"use client";

import { useState } from "react";
import { motion, useReducedMotion } from "motion/react-sync";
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

/** The buttons' size and the gap between them (size-9, gap-1), and the rail's padding (p-1). */
const BUTTON = 36;
const GAP = 4;
const PAD = 4;
const HEIGHT = PAD * 2 + RAIL.length * BUTTON + (RAIL.length - 1) * GAP;

/** The edge that leads snaps ahead, the other one follows: the drop stretches and settles. */
const LEAD = { type: "spring", stiffness: 640, damping: 38 } as const;
const TRAIL = { type: "spring", stiffness: 240, damping: 24, delay: 0.04 } as const;

/**
 * The floating rail at the conversation's edge (like a help desk's): opens
 * the contact or Pipo beside the chat; the open one again closes it. The
 * open one sits on a drop of the store's color that flows from button to
 * button (its edges on two springs); still with reduced motion.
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
  const reduceMotion = useReducedMotion();
  const index = panel ? RAIL.findIndex((item) => item.value === panel) : null;
  // Where the drop is and which way it last went (closed: it stays, faded, where it was).
  // From closed it appears on the button pressed (`jump`): it only flows from one open panel to another.
  const [drop, setDrop] = useState({ at: index ?? 0, down: true, jump: false, open: index !== null });
  if (index !== null && (index !== drop.at || !drop.open)) {
    setDrop({ at: index, down: index > drop.at, jump: !drop.open, open: true });
  } else if (index === null && drop.open) {
    setDrop({ ...drop, open: false });
  }

  const top = PAD + drop.at * (BUTTON + GAP);
  const bottom = HEIGHT - top - BUTTON;
  const still = { duration: 0 };

  return (
    <TooltipProvider delay={300}>
      <div
        role="toolbar"
        aria-label="Painéis da conversa"
        aria-orientation="vertical"
        className={cn(
          "relative flex flex-col gap-1 rounded-full border bg-background/85 p-1 shadow-lg ring-1 ring-black/5 backdrop-blur-md dark:ring-white/5",
          className
        )}
      >
        <motion.span
          aria-hidden
          className="absolute inset-x-1 rounded-full bg-primary shadow-md shadow-primary/30"
          initial={false}
          animate={{ top, bottom, opacity: index === null ? 0 : 1, scale: index === null ? 0.6 : 1 }}
          transition={
            reduceMotion
              ? still
              : {
                  top: drop.jump ? still : drop.down ? TRAIL : LEAD,
                  bottom: drop.jump ? still : drop.down ? LEAD : TRAIL,
                  opacity: { duration: 0.15 },
                  scale: { type: "spring", stiffness: 500, damping: 28 },
                }
          }
        />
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
                      "group/pipo relative size-9 rounded-full transition-colors duration-200 aria-pressed:bg-transparent",
                      on && "text-primary-foreground hover:bg-transparent hover:text-primary-foreground"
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
