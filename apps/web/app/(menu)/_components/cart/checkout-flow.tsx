"use client";

import { useState } from "react";
import type { CreatePublicOrderInput } from "@react-menu/contracts";
import { useRouter } from "next/navigation";
import { Controller, useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { MapPin, User } from "lucide-react";
import { AnimatedPrice } from "@/components/app/animated-price";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Field, FieldContent, FieldDescription, FieldError, FieldGroup, FieldLabel, FieldLegend, FieldSet, FieldTitle } from "@/components/ui/field";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { useAppDispatch, useAppSelector } from "@/redux/hooks";
import { addonLabels } from "@/lib/addon-label";
import { clearCart, lineAddonsInput, lineTotal, type CartLine } from "@/redux/slices/cart";
import { addRecentOrder, rememberCustomer, rememberWhatsAppOptIn } from "@/redux/slices/customer";
import { Checkbox } from "@/components/ui/checkbox";
import { Icons } from "@/components/app/icons";
import { usePlaceOrderMutation } from "@/redux/features/public/publicApi";
import { errorCode, isConnectionError } from "@/utils/get-error-message";
import { releaseIdempotencyKey, stableIdempotencyKey } from "@/lib/idempotency";
import { formatCurrencyBRL, formatPhoneBR } from "@/utils/string";
import { getErrorMessage } from "@/utils/get-error-message";
import { checkoutOptions } from "@/lib/payment-methods";
import { useMenuWait } from "../../_lib/use-menu-wait";
import { useQuotePublicOrderQuery } from "@/redux/features/discount/discountApi";
import type { Step, Store } from "./cart";
import { CouponField, QuoteBreakdown } from "./coupon-field";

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

/** The bag as the API takes it (the order and its quote). */
const orderLines = (lines: CartLine[]) =>
  lines.map((line) => ({
    itemId: line.itemId,
    quantity: line.quantity,
    ...lineAddonsInput(line.addons),
    notes: line.notes || undefined,
  }));

/** Steps 2 and 3 share one form, so going back keeps what was typed. */
export function CheckoutFlow({
  store,
  lines,
  total: bagTotal,
  step,
  onStep,
  onPlaced,
  couponCode,
  onCouponCodeChange,
}: {
  store: Store;
  lines: CartLine[];
  total: number;
  step: "details" | "review";
  onStep: (step: Step) => void;
  onPlaced: (order: { number: number }) => void;
  /** Kept by the bag, so going back and forth keeps it. */
  couponCode: string | null;
  onCouponCodeChange: (code: string | null) => void;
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
  const methods = checkoutOptions(store.paymentMethods, store.cardFees);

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

  const [name, phone] = useWatch({ control: form.control, name: ["name", "phone"] });
  // At review the API prices the bag as the order will be: a promotion that
  // ended since the menu was read, and the coupon. The order alone checks
  // the coupon against the phone's past orders (per customer, first order):
  // a code it refused for this phone is left out of the quote and of the
  // order, and the field says why.
  const phoneDigits = phone.replace(/\D/g, "");
  const [refusedAtOrder, setRefusedAtOrder] = useState<{ code: string; phone: string; error: unknown } | null>(null);
  const refusedHere = couponCode !== null && couponCode === refusedAtOrder?.code && phoneDigits === refusedAtOrder.phone;
  const quoteInput = { lines: orderLines(lines), couponCode: (!refusedHere && couponCode) || undefined, phone: phoneDigits || undefined };
  const quoted = useQuotePublicOrderQuery({ slug: store.slug, input: quoteInput }, { skip: step !== "review" });
  const quote = !quoted.isError ? quoted.currentData : undefined;
  // A coupon the quote refused is not sent: the order goes at the bag's
  // price. Any other failure (offline, 5xx) still sends it: the API decides,
  // and a refusal there is answered below.
  const couponRefused = refusedHere || String(errorCode(quoted.error) ?? "").startsWith("E_COUPON");
  const couponApplies = Boolean(couponCode) && !couponRefused;
  // The last attempt, resent as it was while its key is held: a coupon
  // dropped after a lost answer must not turn the retry into another order.
  const [lastAttempt, setLastAttempt] = useState<{ key: string; input: CreatePublicOrderInput } | null>(null);
  // Never sent while the coupon is being checked: it would go without it.
  const checkingCoupon = Boolean(couponCode) && quoted.isFetching;
  const total = quote?.total ?? bagTotal;

  const continueToReview = async () => {
    if (await form.trigger(["name", "phone"])) onStep("review");
  };

  const submit = async (values: CheckoutValues) => {
    setError(null);
    const notices = store.whatsapp.notifications && values.whatsappOptIn;
    const core = {
      customer: { name: values.name, phone: values.phone },
      paymentMethod: values.paymentMethod,
      notes: values.notes || undefined,
      ...(notices && { whatsappOptIn: true }),
      lines: orderLines(lines),
    };
    // Same order, same key: tapping again after a dropped connection (or
    // reopening the app) returns the order that may already exist. The key
    // follows the order, not the coupon.
    const keyScope = `checkout:${store.slug}`;
    const idempotencyKey = stableIdempotencyKey(keyScope, core);
    const input: CreatePublicOrderInput =
      lastAttempt?.key === idempotencyKey
        ? lastAttempt.input
        : { ...core, ...(couponApplies && couponCode && { couponCode }) };
    setLastAttempt({ key: idempotencyKey, input });
    try {
      const order = await placeOrder({ slug: store.slug, input, idempotencyKey }).unwrap();
      releaseIdempotencyKey(keyScope);
      setLastAttempt(null);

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
      // The coupon ran out (or the bag changed) meanwhile: the field says why, the order waits.
      const code = String(errorCode(err) ?? "");
      if (code.startsWith("E_COUPON")) {
        // Refused, so nothing was created: the next tap may go without it.
        setLastAttempt(null);
        if (couponCode) setRefusedAtOrder({ code: couponCode, phone: phoneDigits, error: err });
        else quoted.refetch();
        setError("O cupom não vale para este pedido (veja o motivo acima). Envie de novo para pedir sem ele, ou remova-o.");
        return;
      }
      if (code === "E_IDEMPOTENCY_KEY_REUSED") {
        setError("Este pedido pode já ter sido enviado. Confira em Meus pedidos antes de enviar de novo.");
        return;
      }
      setError(
        isConnectionError(err)
          ? "A conexão caiu antes da confirmação. Toque em enviar de novo: se o pedido já chegou, ele não será duplicado."
          : getErrorMessage(err as { data?: { error?: string } }, "Não foi possível enviar o pedido.")
      );
      // Prices or availability may have changed: refresh the menu behind the modal.
      router.refresh();
    }
  };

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

          <div className="flex flex-col gap-3">
            <CouponField
              code={couponCode}
              onCodeChange={(code) => {
                setError(null);
                onCouponCodeChange(code);
              }}
              quote={quote}
              error={refusedHere ? refusedAtOrder?.error : quoted.error}
              checking={quoted.isFetching}
            />
            {quote && <QuoteBreakdown quote={quote} />}
          </div>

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
            disabled={methods.length === 0 || checkingCoupon}
          >
            {isLoading ? "Enviando…" : "Fazer pedido"}
            <AnimatedPrice value={total} className="font-semibold" />
          </Button>
        )}
      </div>
    </form>
  );
}
