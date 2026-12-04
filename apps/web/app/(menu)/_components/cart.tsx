"use client";

import { useEffect, useState } from "react";
import Image from "@/components/app/image";
import { useRouter, useSearchParams } from "next/navigation";
import { AnimatePresence, motion } from "motion/react";
import { Controller, useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import {
  ArrowLeft,
  CircleCheck,
  MapPin,
  User,
  Minus,
  Plus,
  ShoppingBag,
  Trash2,
} from "lucide-react";
import type { PublicMenu } from "@react-menu/contracts";
import { ResponsiveModal } from "@/components/app/responsive-modal";
import { AnimatedPrice } from "@/components/app/animated-price";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
  FieldTitle,
} from "@/components/ui/field";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { useAppDispatch, useAppSelector } from "@/redux/hooks";
import { addonLabels } from "@/lib/addon-label";
import { clearCart, lineAddonsInput, lineTotal, setQuantity, type CartLine } from "@/redux/slices/cart";
import { addRecentOrder, rememberCustomer, rememberWhatsAppOptIn } from "@/redux/slices/customer";
import { Checkbox } from "@/components/ui/checkbox";
import { Icons } from "@/components/app/icons";
import { usePlaceOrderMutation } from "@/redux/features/public/publicApi";
import { isConnectionError } from "@/utils/get-error-message";
import { releaseIdempotencyKey, stableIdempotencyKey } from "@/lib/idempotency";
import { useRehydrated } from "@/hooks/use-rehydrated";
import { formatCurrencyBRL, formatPhoneBR } from "@/utils/string";
import { getErrorMessage } from "@/utils/get-error-message";
import { cn } from "@/lib/utils";
import { formatPercent } from "@/lib/card-fee";
import { CHECKOUT_METHODS } from "@/lib/payment-methods";
import { useMenuWait } from "../_lib/use-menu-wait";

type Store = PublicMenu["store"];

/** Floating "view bag" bar + the bag/checkout modal. */
/** Units the stock still makes per item id (null = no limit), from the menu. */
export type StockMap = Record<string, number | null>;

export function Cart({ store, stock }: { store: Store; stock: StockMap }) {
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
  const total = lines.reduce((sum, line) => sum + lineTotal(line), 0);

  // "Pedir de novo" lands here with ?sacola=1: the bag opens once restored.
  // Read reactively: right after the navigation window.location still has the
  // old URL, and the bag would only pop up on a later render (over the item
  // the customer opened next).
  const wantsBag = useSearchParams().get("sacola") === "1";
  const [autoOpenHandled, setAutoOpenHandled] = useState(false);
  // Closing it drops ?sacola=1 (replaceState updates the search params): a
  // later "Pedir de novo" on this same page (the menu's "O de sempre") asks again.
  const [askedBag, setAskedBag] = useState(wantsBag);
  if (wantsBag !== askedBag) {
    setAskedBag(wantsBag);
    if (wantsBag) setAutoOpenHandled(false);
  }
  const autoOpen = rehydrated && !autoOpenHandled && count > 0 && wantsBag;
  const changeOpen = (next: boolean) => {
    setOpen(next);
    if (!next && autoOpen) {
      setAutoOpenHandled(true);
      const url = new URL(window.location.href);
      url.searchParams.delete("sacola");
      window.history.replaceState(null, "", url);
    }
  };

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

      <ResponsiveModal open={open || autoOpen} onOpenChange={changeOpen} title="Sua sacola" className="sm:max-w-md">
        {placed ? (
          <OrderPlaced number={placed.number} />
        ) : (
          <CartContent store={store} stock={stock} lines={lines} total={total} onPlaced={setPlaced} />
        )}
      </ResponsiveModal>
    </>
  );
}

type Step = "bag" | "details" | "review";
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
  onPlaced,
}: {
  store: Store;
  stock: StockMap;
  lines: CartLine[];
  total: number;
  onPlaced: (order: { number: number }) => void;
}) {
  const remembered = useAppSelector((state) => Boolean(state.customer.name && state.customer.phone));
  const [step, setStep] = useState<Step>("bag");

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
        <BagStep lines={lines} stock={stock} total={total} onNext={() => setStep(remembered ? "review" : "details")} storeOpen={store.isOpen} />
      ) : (
        <CheckoutFlow
          store={store}
          lines={lines}
          total={total}
          step={step}
          onStep={setStep}
          onPlaced={onPlaced}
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

function BagStep({
  lines,
  stock,
  total,
  storeOpen,
  onNext,
}: {
  lines: CartLine[];
  stock: StockMap;
  total: number;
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

const CheckoutSchema = z.object({
  name: z.string().trim().min(2, "Como podemos te chamar?").max(80),
  phone: z
    .string()
    .refine((value) => [10, 11].includes(value.replace(/\D/g, "").length), "Informe DDD + número"),
  paymentMethod: z.enum(["pix", "card", "counter"]),
  notes: z.string().max(500).optional(),
  /** "Receber avisos pelo WhatsApp" (ADR 0025): opt-in, remembered for next time. */
  whatsappOptIn: z.boolean(),
});
type CheckoutValues = z.infer<typeof CheckoutSchema>;

/** Steps 2 and 3 share one form, so going back keeps what was typed. */
function CheckoutFlow({
  store,
  lines,
  total,
  step,
  onStep,
  onPlaced,
}: {
  store: Store;
  lines: CartLine[];
  total: number;
  step: "details" | "review";
  onStep: (step: Step) => void;
  onPlaced: (order: { number: number }) => void;
}) {
  const router = useRouter();
  const dispatch = useAppDispatch();
  const customer = useAppSelector((state) => state.customer);
  const [placeOrder, { isLoading }] = usePlaceOrderMutation();
  const [error, setError] = useState<string | null>(null);
  // For this bag's pastries (drinks don't go to the kitchen).
  const wait = useMenuWait(store, lines);

  // The API lists what this store accepts; online methods are paid on the
  // order page right after (no redirect).
  // A card fee passed on is told here, before the order is placed.
  const methods = store.paymentMethods.map((value) => {
    const method = { value, ...CHECKOUT_METHODS[value] };
    const fees = store.cardFees;
    if (value !== "card" || !fees) return method;
    const parts = [
      fees.credit > 0 && `${formatPercent(fees.credit)} no crédito`,
      fees.debit > 0 && `${formatPercent(fees.debit)} no débito`,
    ].filter(Boolean);
    return { ...method, hint: `Aqui mesmo no app · taxa de ${parts.join(" e ")}` };
  });

  const form = useForm<CheckoutValues>({
    resolver: zodResolver(CheckoutSchema),
    defaultValues: {
      name: customer.name,
      phone: formatPhoneBR(customer.phone),
      paymentMethod: methods[0]?.value ?? "counter",
      notes: "",
      whatsappOptIn: customer.whatsappOptIn ?? false,
    },
  });

  const continueToReview = async () => {
    if (await form.trigger(["name", "phone"])) onStep("review");
  };

  const submit = async (values: CheckoutValues) => {
    setError(null);
    const notices = store.whatsapp.notifications && values.whatsappOptIn;
    const input = {
      customer: { name: values.name, phone: values.phone },
      paymentMethod: values.paymentMethod,
      notes: values.notes || undefined,
      ...(notices && { whatsappOptIn: true }),
      lines: lines.map((line) => ({
        itemId: line.itemId,
        quantity: line.quantity,
        ...lineAddonsInput(line.addons),
        notes: line.notes || undefined,
      })),
    };
    // Same order, same key: tapping again after a dropped connection (or
    // reopening the app) returns the order that may already exist.
    const keyScope = `checkout:${store.slug}`;
    try {
      const order = await placeOrder({
        slug: store.slug,
        input,
        idempotencyKey: stableIdempotencyKey(keyScope, input),
      }).unwrap();
      releaseIdempotencyKey(keyScope);

      dispatch(rememberCustomer({ name: values.name, phone: values.phone }));
      if (store.whatsapp.notifications) dispatch(rememberWhatsAppOptIn(values.whatsappOptIn));
      dispatch(
        addRecentOrder({
          publicToken: order.publicToken,
          storeSlug: store.slug,
          storeName: store.name,
          number: order.number,
          total: order.total,
          createdAt: order.createdAt,
        })
      );
      // The bag shows the confirmation (not an empty bag) until the tracking
      // page replaces the menu.
      onPlaced({ number: order.number });
      dispatch(clearCart());
      router.push(`/pedido/${order.publicToken}`);
    } catch (err) {
      setError(
        isConnectionError(err)
          ? "A conexão caiu antes da confirmação. Toque em enviar de novo: se o pedido já chegou, ele não será duplicado."
          : getErrorMessage(err as { data?: { error?: string } }, "Não foi possível enviar o pedido.")
      );
      // Prices or availability may have changed: refresh the menu behind the modal.
      router.refresh();
    }
  };

  const [name, phone] = useWatch({ control: form.control, name: ["name", "phone"] });

  return (
    <form onSubmit={form.handleSubmit(submit)} className="flex flex-col">
      {step === "details" ? (
        <div className="flex flex-col gap-4 p-4 pt-0">
          <div>
            <h3 className="font-semibold">Quem vai retirar?</h3>
            <p className="text-sm text-muted-foreground">Chamamos pelo nome no balcão. O celular é só para o pedido.</p>
          </div>
          <FieldGroup>
            <Controller
              name="name"
              control={form.control}
              render={({ field, fieldState }) => (
                <Field data-invalid={fieldState.invalid}>
                  <FieldLabel htmlFor="checkout-name">Seu nome</FieldLabel>
                  <Input {...field} id="checkout-name" autoComplete="name" placeholder="Ex.: Ana" aria-invalid={fieldState.invalid} />
                  {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
                </Field>
              )}
            />
            <Controller
              name="phone"
              control={form.control}
              render={({ field, fieldState }) => (
                <Field data-invalid={fieldState.invalid}>
                  <FieldLabel htmlFor="checkout-phone">Celular (WhatsApp)</FieldLabel>
                  <Input
                    {...field}
                    id="checkout-phone"
                    type="tel"
                    inputMode="tel"
                    autoComplete="tel-national"
                    placeholder="(11) 98765-4321"
                    aria-invalid={fieldState.invalid}
                    onChange={(event) => field.onChange(formatPhoneBR(event.target.value))}
                  />
                  {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
                </Field>
              )}
            />
          </FieldGroup>
        </div>
      ) : (
        <div className="flex flex-col gap-5 p-4 pt-0">
          <div className="flex items-center gap-3 rounded-xl border p-3">
            <span className="flex size-9 items-center justify-center rounded-full bg-primary/10 text-primary">
              <User className="size-4" />
            </span>
            <div className="min-w-0 flex-1 text-sm">
              <p className="font-medium">{name}</p>
              <p className="text-muted-foreground">{phone}</p>
            </div>
            <Button type="button" variant="ghost" size="sm" onClick={() => onStep("details")}>
              Alterar
            </Button>
          </div>

          <section aria-labelledby="checkout-summary">
            <h3 id="checkout-summary" className="mb-2 text-sm font-semibold">
              Seu pedido
            </h3>
            <ul className="flex flex-col gap-1.5 rounded-xl bg-muted/40 p-3 text-sm">
              {lines.map((line) => (
                <li key={line.key} className="flex justify-between gap-3">
                  <span className="min-w-0">
                    <span className="font-medium tabular-nums">{line.quantity}×</span> {line.name}
                    {line.addons.length > 0 && (
                      <span className="block truncate text-xs text-muted-foreground">
                        + {addonLabels(line.addons).join(", ")}
                      </span>
                    )}
                  </span>
                  <span className="shrink-0 tabular-nums">{formatCurrencyBRL(lineTotal(line))}</span>
                </li>
              ))}
            </ul>
            <p className="mt-2 flex items-start gap-1.5 text-xs text-muted-foreground">
              <MapPin className="mt-0.5 size-3.5 shrink-0" />
              Retirada no balcão{store.address ? ` · ${store.address}` : ""} ·{" "}
              {wait.minutes === 0
                ? "fica pronto assim que o pedido for feito"
                : `fica pronto em cerca de ${wait.minutes} min${wait.live ? ", pela fila da cozinha agora" : ""}`}
            </p>
          </section>

          <FieldSet>
            <FieldLegend variant="label">Como você prefere pagar?</FieldLegend>
            <Controller
              name="paymentMethod"
              control={form.control}
              render={({ field }) => (
                <RadioGroup name={field.name} value={field.value} onValueChange={field.onChange}>
                  {methods.map((method) => (
                    <FieldLabel key={method.value} htmlFor={`pay-${method.value}`}>
                      <Field orientation="horizontal">
                        <method.icon className="size-5 shrink-0 text-primary" />
                        <FieldContent>
                          <FieldTitle>{method.label}</FieldTitle>
                          <FieldDescription>{method.hint}</FieldDescription>
                        </FieldContent>
                        <RadioGroupItem value={method.value} id={`pay-${method.value}`} />
                      </Field>
                    </FieldLabel>
                  ))}
                </RadioGroup>
              )}
            />
          </FieldSet>

          {store.whatsapp.notifications && (
            <Controller
              name="whatsappOptIn"
              control={form.control}
              render={({ field }) => (
                <FieldLabel htmlFor="checkout-whatsapp">
                  <Field orientation="horizontal">
                    <Checkbox
                      id="checkout-whatsapp"
                      checked={field.value}
                      onCheckedChange={(checked) => field.onChange(checked === true)}
                    />
                    <FieldContent>
                      <FieldTitle>
                        <Icons.whatsapp className="size-4 text-whatsapp" /> Receber avisos pelo WhatsApp
                      </FieldTitle>
                      <FieldDescription>
                        Quando a loja receber o pedido e quando ele ficar pronto, no {phone}.
                      </FieldDescription>
                    </FieldContent>
                  </Field>
                </FieldLabel>
              )}
            />
          )}

          <Controller
            name="notes"
            control={form.control}
            render={({ field }) => (
              <Field>
                <FieldLabel htmlFor="checkout-notes">Observação do pedido (opcional)</FieldLabel>
                <Textarea {...field} id="checkout-notes" rows={2} maxLength={500} placeholder="Ex.: vou chegar às 19h30" />
              </Field>
            )}
          />

          {error && (
            <Alert variant="destructive">
              <AlertTitle>Pedido não enviado</AlertTitle>
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}
        </div>
      )}

      {/* Pinned only with room: with the keyboard open it would cover the name and phone. */}
      <div className="flex flex-col gap-3 border-t bg-background/95 p-4 backdrop-blur tall:sticky tall:bottom-0">
        {/* Distinct keys: reusing one <button> and flipping its type to "submit"
            mid-click would submit the order straight from the details step. */}
        {step === "details" ? (
          <Button
            key="continue"
            type="button"
            size="lg"
            className="h-11 w-full rounded-full"
            onClick={() => void continueToReview()}
          >
            Continuar
          </Button>
        ) : (
          <Button
            key="submit"
            type="submit"
            size="lg"
            className="h-12 w-full justify-between rounded-full px-5"
            loading={isLoading}
            disabled={methods.length === 0}
          >
            {isLoading ? "Enviando…" : "Fazer pedido"}
            <AnimatedPrice value={total} className="font-semibold" />
          </Button>
        )}
      </div>
    </form>
  );
}
