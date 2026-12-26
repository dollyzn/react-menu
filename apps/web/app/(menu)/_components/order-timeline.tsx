"use client";

import { motion } from "motion/react-sync";
import { format, parseISO } from "date-fns";
import { Check, ChefHat, PartyPopper, ReceiptText, ShoppingBag } from "lucide-react";
import type { OrderStatus, PublicOrder } from "@react-menu/contracts";
import { cn } from "@/lib/utils";
import { reachedAt } from "../_lib/reached-at";

const STEPS: { status: OrderStatus; label: string; icon: typeof Check }[] = [
  { status: "received", label: "Pedido recebido", icon: ReceiptText },
  { status: "preparing", label: "Em preparo", icon: ChefHat },
  { status: "ready", label: "Pronto para retirada", icon: ShoppingBag },
  { status: "completed", label: "Retirado", icon: PartyPopper },
];

/** "Andamento do pedido": each step, when it was reached, and the current one pulsing. */
export function OrderTimeline({ order }: { order: PublicOrder }) {
  const at = (status: OrderStatus) => reachedAt(order, status);
  const currentStep = STEPS.findIndex((step) => step.status === order.status);
  return (
    <ol className="mt-6" aria-label="Andamento do pedido">
      {STEPS.map((step, index) => {
        const done = index < currentStep || order.status === "completed";
        const active = index === currentStep && order.status !== "completed";
        return (
          <li key={step.status} className="relative flex gap-4 pb-6 last:pb-0">
            {index < STEPS.length - 1 && (
              <span
                aria-hidden
                className={cn(
                  "absolute top-10 left-5 h-[calc(100%-2.5rem)] w-0.5 -translate-x-1/2 rounded-full",
                  done ? "bg-primary" : "bg-border"
                )}
              />
            )}
            <motion.span
              animate={active ? { scale: [1, 1.08, 1] } : { scale: 1 }}
              transition={active ? { repeat: Infinity, duration: 1.6 } : undefined}
              className={cn(
                "relative flex size-10 shrink-0 items-center justify-center rounded-full border-2",
                done && "border-primary bg-primary text-primary-foreground",
                active && "border-primary bg-primary/10 text-primary",
                !done && !active && "border-border text-muted-foreground"
              )}
            >
              {done ? <Check className="size-5" /> : <step.icon className="size-5" />}
            </motion.span>
            <div className="pt-2">
              <p className={cn("font-medium", !done && !active && "text-muted-foreground")}>{step.label}</p>
              {(done || active) && at(step.status) ? (
                <p className="text-xs text-muted-foreground tabular-nums">
                  {active ? "Agora · " : ""}
                  {format(parseISO(at(step.status)!), "HH:mm")}
                </p>
              ) : (
                active && <p className="text-xs text-muted-foreground">Agora</p>
              )}
            </div>
          </li>
        );
      })}
    </ol>
  );
}
