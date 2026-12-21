"use client";

import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { AnimatePresence, motion } from "motion/react-sync";
import { ArrowLeft, CircleCheck, ShoppingBag } from "lucide-react";
import type { PublicMenu, PublicMenuItem } from "@react-menu/contracts";
import { ResponsiveModal } from "@/components/app/responsive-modal";
import { AnimatedPrice } from "@/components/app/animated-price";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { useAppSelector } from "@/redux/hooks";
import { lineTotal, type CartLine } from "@/redux/slices/cart";
import { bagBundles } from "@/lib/bundles";
import { useRehydrated } from "@/hooks/use-rehydrated";
import { cn } from "@/lib/utils";
import { BagStep } from "./bag-step";
import { CheckoutFlow } from "./checkout-flow";

export type Store = PublicMenu["store"];

/** Units the stock still makes per item id (null = no limit), from the menu. */
export type StockMap = Record<string, number | null>;

/** Floating "view bag" bar + the bag/checkout modal. */
export function Cart({
  store,
  stock,
  items,
}: {
  store: Store;
  stock: StockMap;
  items: Map<string, PublicMenuItem>;
}) {
  const rehydrated = useRehydrated();
  const cart = useAppSelector((state) => state.cart);
  const [open, setOpen] = useState(false);
  /** The order just placed: the bag shows it while the tracking page loads. */
  const [placed, setPlaced] = useState<{ number: number } | null>(null);
  // Coming back to the menu later starts with the bag closed.
  useEffect(
    () => () => {
      setOpen(false);
      setPlaced(null);
    },
    []
  );

  const lines = cart.storeSlug === store.slug ? cart.lines : [];
  const count = lines.reduce((sum, line) => sum + line.quantity, 0);
  // "Leve N, pague M" counts the whole bag (the review is priced by the API).
  const bundles = bagBundles(lines, items);
  const total = Math.round((lines.reduce((sum, line) => sum + lineTotal(line), 0) - bundles.off) * 100) / 100;

  // "Pedir de novo" lands here with ?sacola=1: the bag opens once restored.
  // Read reactively: right after the navigation window.location still has the
  // old URL, and the bag would only pop up on a later render (over the item
  // the customer opened next).
  const wantsBag = useSearchParams().get("sacola") === "1";
  const wantsBagNow = rehydrated && count > 0 && wantsBag;
  // The bag takes ?sacola=1 over: it opens by its own state and drops the
  // param (replaceState updates the search params, so a later "Pedir de novo"
  // on this same page, the menu's "O de sempre", asks again). Dropped before
  // the drawer pushes its history entry on the next render (back closes it,
  // `useBackToClose`), so going back lands on the URL without it and never
  // opens the bag again. An effect declared after the reset above: in
  // development React runs that cleanup once on mount, and a bag opened
  // while rendering was closed by it.
  useEffect(() => {
    if (!wantsBagNow) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- syncing with the URL (external), once per request
    setOpen(true);
    const url = new URL(window.location.href);
    url.searchParams.delete("sacola");
    window.history.replaceState(null, "", url);
  }, [wantsBagNow]);

  return (
    <>
      <AnimatePresence>
        {rehydrated && count > 0 && (
          <motion.div
            initial={{ y: 96, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: 96, opacity: 0 }}
            transition={{ type: "spring", stiffness: 380, damping: 32 }}
            className="fixed inset-x-0 bottom-0 z-40 p-4 pb-[max(1rem,env(safe-area-inset-bottom))]"
          >
            <Button
              size="lg"
              onClick={() => setOpen(true)}
              className="mx-auto flex h-14 w-full max-w-md justify-between rounded-2xl px-4 text-base shadow-xl shadow-primary/25"
            >
              <span className="flex items-center gap-3">
                <span className="relative">
                  <ShoppingBag className="size-5" />
                  <motion.span
                    key={count}
                    initial={{ scale: 0.4 }}
                    animate={{ scale: 1 }}
                    className="absolute -top-2 -right-2.5 flex size-5 items-center justify-center rounded-full bg-background text-xs font-bold text-foreground"
                  >
                    {count}
                  </motion.span>
                </span>
                Ver sacola
              </span>
              <AnimatedPrice value={total} className="font-semibold" />
            </Button>
          </motion.div>
        )}
      </AnimatePresence>

      <ResponsiveModal open={open} onOpenChange={setOpen} title="Sua sacola" className="sm:max-w-md">
        {placed ? (
          <OrderPlaced number={placed.number} />
        ) : (
          <CartContent store={store} stock={stock} lines={lines} total={total} bundles={bundles} onPlaced={setPlaced} />
        )}
      </ResponsiveModal>
    </>
  );
}

export type Step = "bag" | "details" | "review";
const STEPS: { id: Step; label: string }[] = [
  { id: "bag", label: "Sacola" },
  { id: "details", label: "Seus dados" },
  { id: "review", label: "Pagamento" },
];

function CartContent({
  store,
  stock,
  lines,
  total,
  bundles,
  onPlaced,
}: {
  store: Store;
  stock: StockMap;
  lines: CartLine[];
  total: number;
  /** "Leve N, pague M" on the bag: what it takes off the lines as shown. */
  bundles: { off: number; labels: string[] };
  onPlaced: (order: { number: number }) => void;
}) {
  const remembered = useAppSelector((state) => Boolean(state.customer.name && state.customer.phone));
  const [step, setStep] = useState<Step>("bag");
  // The coupon typed at the review, kept while the bag is open.
  const [couponCode, setCouponCode] = useState<string | null>(null);

  if (lines.length === 0) {
    return (
      <div className="flex flex-col items-center gap-2 px-4 py-12 text-center text-muted-foreground">
        <ShoppingBag className="size-10" />
        <p className="font-medium text-foreground">Sua sacola está vazia</p>
        <p className="text-sm">Escolha algo gostoso no cardápio.</p>
      </div>
    );
  }

  return (
    <div className="flex flex-col">
      <Stepper current={step} onBack={step === "bag" ? undefined : () => setStep(step === "review" && !remembered ? "details" : "bag")} />
      {step === "bag" ? (
        // Returning customers skip straight to the review.
        <BagStep lines={lines} stock={stock} total={total} bundles={bundles} onNext={() => setStep(remembered ? "review" : "details")} storeOpen={store.isOpen} />
      ) : (
        <CheckoutFlow
          store={store}
          lines={lines}
          total={total}
          step={step}
          onStep={setStep}
          onPlaced={onPlaced}
          couponCode={couponCode}
          onCouponCodeChange={setCouponCode}
        />
      )}
    </div>
  );
}

/**
 * Shown from the order's confirmation until the tracking page opens: the bag
 * stays up instead of closing on an empty bag while a slow connection loads
 * the next page.
 */
function OrderPlaced({ number }: { number: number }) {
  return (
    <motion.div
      initial={{ opacity: 0, scale: 0.96 }}
      animate={{ opacity: 1, scale: 1 }}
      className="flex flex-col items-center gap-3 px-4 py-12 text-center"
      role="status"
    >
      <motion.span
        initial={{ scale: 0 }}
        animate={{ scale: 1 }}
        transition={{ type: "spring", stiffness: 420, damping: 18, delay: 0.05 }}
        className="flex size-14 items-center justify-center rounded-full bg-success/10 text-success"
      >
        <CircleCheck className="size-8" />
      </motion.span>
      <p className="text-lg font-semibold">Pedido #{number} enviado!</p>
      <p className="flex items-center gap-2 text-sm text-muted-foreground">
        <Spinner aria-hidden /> Abrindo o acompanhamento…
      </p>
    </motion.div>
  );
}

/** Progress across the three steps; "Voltar" goes one step back. */
function Stepper({ current, onBack }: { current: Step; onBack?: () => void }) {
  const index = STEPS.findIndex((step) => step.id === current);
  return (
    <div className="flex flex-col gap-2 px-4 pt-1 pb-3">
      <div className="flex items-center gap-2">
        {onBack ? (
          <Button type="button" variant="ghost" size="icon-sm" className="-ml-2 rounded-full" aria-label="Voltar" onClick={onBack}>
            <ArrowLeft />
          </Button>
        ) : (
          <span className="size-2" />
        )}
        <ol className="flex flex-1 items-center gap-1 text-xs font-medium" aria-label="Etapas do pedido">
          {STEPS.map((step, i) => (
            <li
              key={step.id}
              aria-current={i === index ? "step" : undefined}
              className={cn("flex flex-1 flex-col gap-1.5", i <= index ? "text-foreground" : "text-muted-foreground")}
            >
              <span className={cn("h-1 rounded-full transition-colors", i <= index ? "bg-primary" : "bg-muted")} />
              {step.label}
            </li>
          ))}
        </ol>
      </div>
    </div>
  );
}
