"use client";

import { useState } from "react";
import Image from "@/components/app/image";
import { AnimatePresence, motion } from "motion/react-sync";
import { BadgePercent, Minus, Plus, Trash2 } from "lucide-react";
import { AnimatedPrice } from "@/components/app/animated-price";
import { Button } from "@/components/ui/button";
import { useAppDispatch } from "@/redux/hooks";
import { addonLabels } from "@/lib/addon-label";
import { lineTotal, setQuantity, type CartLine } from "@/redux/slices/cart";
import { formatCurrencyBRL } from "@/utils/string";
import type { StockMap } from "./cart";

export function BagStep({
  lines,
  stock,
  total,
  bundles,
  storeOpen,
  onNext,
}: {
  lines: CartLine[];
  stock: StockMap;
  total: number;
  /** "Leve N, pague M": what it takes off the lines as shown (ADR 0029). */
  bundles: { off: number; labels: string[] };
  storeOpen: boolean;
  onNext: () => void;
}) {
  const dispatch = useAppDispatch();
  const inBag = (itemId: string) =>
    lines.filter((line) => line.itemId === itemId).reduce((sum, line) => sum + line.quantity, 0);
  const left = (itemId: string) => stock[itemId] ?? null;
  /** The line whose "+" just hit the stock limit. */
  const [limited, setLimited] = useState<string | null>(null);

  const increase = (line: CartLine) => {
    const units = left(line.itemId);
    if (units !== null && inBag(line.itemId) >= units) {
      // Said on the line itself: a toast would cover the bag on a phone.
      setLimited(line.key);
      return;
    }
    setLimited(null);
    dispatch(setQuantity({ key: line.key, quantity: line.quantity + 1 }));
  };

  return (
    <div className="flex flex-col">
      <ul className="divide-y px-4">
        <AnimatePresence initial={false}>
          {lines.map((line) => (
            <motion.li
              key={line.key}
              layout
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: "auto" }}
              exit={{ opacity: 0, height: 0 }}
              className="flex gap-3 py-3"
            >
              <div className="relative size-14 shrink-0 overflow-hidden rounded-lg bg-muted">
                {line.photoUrl && <Image src={line.photoUrl} blurDataURL={line.photoBlur} alt="" fill sizes="56px" className="object-cover" />}
              </div>
              <div className="min-w-0 flex-1">
                <p className="font-medium leading-snug">{line.name}</p>
                {line.addons.length > 0 && (
                  <p className="text-xs text-muted-foreground">
                    + {addonLabels(line.addons).join(", ")}
                  </p>
                )}
                {line.notes && <p className="text-xs text-muted-foreground italic">“{line.notes}”</p>}
                <p className="mt-1 text-sm font-semibold">{formatCurrencyBRL(lineTotal(line))}</p>
                {limited === line.key && inBag(line.itemId) === left(line.itemId) && (
                  <p role="status" className="mt-1 text-xs font-medium text-warning">
                    Só temos {left(line.itemId)} agora.
                  </p>
                )}
                {left(line.itemId) !== null && inBag(line.itemId) > left(line.itemId)! && (
                  <p role="alert" className="mt-1 text-xs font-medium text-warning">
                    {left(line.itemId) === 0
                      ? "Acabou agora: remova para continuar."
                      : `Só temos ${left(line.itemId)} agora: diminua para continuar.`}
                  </p>
                )}
              </div>
              <div className="flex items-center self-center rounded-full border">
                <Button
                  variant="ghost"
                  size="icon-sm"
                  className="rounded-full"
                  aria-label={line.quantity === 1 ? `Remover ${line.name}` : `Diminuir ${line.name}`}
                  onClick={() => dispatch(setQuantity({ key: line.key, quantity: line.quantity - 1 }))}
                >
                  {line.quantity === 1 ? <Trash2 className="text-destructive" /> : <Minus />}
                </Button>
                <span className="w-6 text-center text-sm font-semibold tabular-nums">{line.quantity}</span>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  className="rounded-full"
                  aria-label={`Aumentar ${line.name}`}
                  onClick={() => increase(line)}
                >
                  <Plus />
                </Button>
              </div>
            </motion.li>
          ))}
        </AnimatePresence>
      </ul>
      <div className="sticky bottom-0 flex flex-col gap-3 border-t bg-background/95 p-4 backdrop-blur">
        {bundles.off > 0 && (
          <div className="flex items-center justify-between text-sm text-destructive">
            <span className="flex items-center gap-1">
              <BadgePercent aria-hidden className="size-3.5" /> {bundles.labels.join(" · ")}
            </span>
            <span className="tabular-nums">−{formatCurrencyBRL(bundles.off)}</span>
          </div>
        )}
        <div className="flex items-center justify-between font-semibold">
          <span>Total</span>
          <AnimatedPrice value={total} className="text-lg" />
        </div>
        <Button size="lg" className="h-11 w-full rounded-full" disabled={!storeOpen} onClick={onNext}>
          {storeOpen ? "Continuar" : "A loja está fechada agora"}
        </Button>
      </div>
    </div>
  );
}
