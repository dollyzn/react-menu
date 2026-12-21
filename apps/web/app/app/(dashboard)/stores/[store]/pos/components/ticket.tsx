import { useRef } from "react";
import { AnimatePresence, motion } from "motion/react-sync";
import { BadgePercent, CirclePlus, Clock, Gift, ListPlus, Minus, Pencil, Phone, Plus, ReceiptText, SmartphoneNfc, Trash2, X } from "lucide-react";
import type { CounterPaymentMethod, Order } from "@react-menu/contracts";
import { COUNTER_METHOD_ORDER, COUNTER_METHODS } from "@/components/app/payments/counter-methods";
import { AnimatedPrice } from "@/components/app/animated-price";
import { CustomerAutocomplete } from "@/components/app/customers/customer-autocomplete";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { addonLabels } from "@/lib/addon-label";
import { useFieldDraft } from "@/hooks/use-field-draft";
import { blurOnEnter } from "@/lib/enter-key";
import { cn } from "@/lib/utils";
import { formatCurrencyBRL, formatPhoneBR } from "@/utils/string";
import { lineDiscount, lineNet, lineTotal, unitTotal, type TicketLine } from "@/components/app/pos/ticket-lines";

/** A new order's coupon, discount and surcharge by hand, as the ticket shows them. */
export type TicketDiscounts = {
  /** Items, promotions and the lines' discounts applied. */
  subtotal: number;
  coupon: {
    code: string;
    off: number;
    /** R$ still missing for its minimum. */
    missing: number;
    /** For some items, none of them on the ticket. */
    uncovered: boolean;
  } | null;
  manual: { off: number; label: string; reason: string | null } | null;
  surcharge: { amount: number; label: string; reason: string | null } | null;
};

/** Subtotal, coupon, discount and surcharge above the total, each one removable. */
function DiscountRows({
  discounts,
  onRemoveCoupon,
  onRemoveDiscount,
  onRemoveSurcharge,
}: {
  discounts: TicketDiscounts;
  onRemoveCoupon: () => void;
  onRemoveDiscount: () => void;
  onRemoveSurcharge: () => void;
}) {
  const { coupon, manual, surcharge } = discounts;
  return (
    <dl className="flex flex-col gap-1 text-sm">
      <div className="flex justify-between text-muted-foreground">
        <dt>Subtotal</dt>
        <dd className="tabular-nums">{formatCurrencyBRL(discounts.subtotal)}</dd>
      </div>
      {coupon && (
        <div className="flex items-center justify-between gap-2">
          <dt className="flex min-w-0 items-center gap-1">
            <span className="truncate">
              Cupom <span className="font-mono font-medium tracking-wider">{coupon.code}</span>
            </span>
            <Button variant="ghost" size="icon-xs" aria-label={`Tirar o cupom ${coupon.code}`} onClick={onRemoveCoupon}>
              <X />
            </Button>
          </dt>
          <dd
            className={cn("tabular-nums", coupon.missing || coupon.uncovered ? "text-xs text-warning" : "text-success")}
          >
            {coupon.uncovered
              ? "sem os itens do cupom"
              : coupon.missing
                ? `faltam ${formatCurrencyBRL(coupon.missing)}`
                : `−${formatCurrencyBRL(coupon.off)}`}
          </dd>
        </div>
      )}
      {manual && (
        <div className="flex items-center justify-between gap-2">
          <dt className="flex min-w-0 items-center gap-1">
            <span className="truncate">
              Desconto {manual.label}
              {manual.reason && <span className="text-muted-foreground"> · {manual.reason}</span>}
            </span>
            <Button variant="ghost" size="icon-xs" aria-label="Tirar o desconto" onClick={onRemoveDiscount}>
              <X />
            </Button>
          </dt>
          <dd className="text-success tabular-nums">−{formatCurrencyBRL(manual.off)}</dd>
        </div>
      )}
      {surcharge && (
        <div className="flex items-center justify-between gap-2">
          <dt className="flex min-w-0 items-center gap-1">
            <span className="truncate">
              Adicional {surcharge.label}
              {surcharge.reason && <span className="text-muted-foreground"> · {surcharge.reason}</span>}
            </span>
            <Button variant="ghost" size="icon-xs" aria-label="Tirar o adicional" onClick={onRemoveSurcharge}>
              <X />
            </Button>
          </dt>
          <dd className="tabular-nums">+{formatCurrencyBRL(surcharge.amount)}</dd>
        </div>
      )}
    </dl>
  );
}

/** The POS ticket: the customer, the lines and how it is sent (side panel, or the phone drawer). */
export function Ticket({
  storeId,
  lines,
  count,
  total,
  customerName,
  customerPhone,
  customerKey,
  onCustomerName,
  onCustomerPhone,
  onQuantity,
  onEdit,
  canIncrease,
  onClear,
  onSend,
  onSendAndCharge,
  chargeFirst = false,
  sending,
  blocked,
  addingTo,
  onLeaveAdding,
  inModal,
  discounts,
  onDiscount,
  onRemoveCoupon,
  onRemoveDiscount,
  onSurcharge,
  onRemoveSurcharge,
  onLineDiscount,
  onSendFree,
}: {
  storeId: string;
  lines: TicketLine[];
  count: number;
  total: number;
  customerName: string;
  customerPhone: string;
  /** Changes when the customer is reset or filled from elsewhere: the fields drop what is being typed. */
  customerKey: number;
  onCustomerName: (value: string) => void;
  onCustomerPhone: (value: string) => void;
  onQuantity: (key: string, delta: number) => void;
  /** Opens the line to change its choices, notes or quantity. */
  onEdit: (key: string) => void;
  /** False when the stock allows no more units of that item. */
  canIncrease: (itemId: string) => boolean;
  onClear: () => void;
  /** Sends the order paid with that method, or to be received later (none). */
  onSend: (method?: CounterPaymentMethod) => void;
  /** With a card machine on: send, then charge it there. */
  onSendAndCharge?: () => void;
  /** The machine charges first; the kitchen gets the order once it is approved. */
  chargeFirst?: boolean;
  sending: boolean;
  /** Nothing can be sent (the order being added to isn't ready for it). */
  blocked: boolean;
  /** Adding to an order in the queue: the customer is the order's, the buttons add. */
  addingTo: Order | null;
  onLeaveAdding: () => void;
  /** In the phone drawer/dialog the parent scrolls, so the footer sticks. */
  inModal?: boolean;
  /** A new order's coupon, discount and surcharge; null when it has none. */
  discounts: TicketDiscounts | null;
  /** Opens "Desconto ou cupom" (new orders only). */
  onDiscount?: () => void;
  onRemoveCoupon: () => void;
  onRemoveDiscount: () => void;
  /** Opens "Adicional" (new orders only). */
  onSurcharge?: () => void;
  onRemoveSurcharge: () => void;
  /** Opens the discount of one line (new orders only). */
  onLineDiscount?: (key: string) => void;
  /** Total 0 (a courtesy): sent paid, nothing to receive. */
  onSendFree: () => void;
}) {
  const phoneRef = useRef<HTMLInputElement>(null);
  const phone = useFieldDraft(customerPhone, onCustomerPhone, customerKey);
  const free = !addingTo && lines.length > 0 && total === 0;
  return (
    <div className={cn("flex flex-col", !inModal && "h-full min-h-0")}>
      <div className={cn("flex items-center justify-between gap-2 px-4 pt-4", inModal && "pr-14")}>
        <h2 className="flex items-center gap-2 font-semibold">
          <ReceiptText className="size-4 text-primary" /> Comanda
          {count > 0 && (
            <span className="text-sm font-normal text-muted-foreground">
              · {count} {count === 1 ? "item" : "itens"}
            </span>
          )}
        </h2>
        {lines.length > 0 && (
          <Button variant="ghost" size="sm" className="text-muted-foreground" onClick={onClear}>
            <Trash2 /> Limpar
          </Button>
        )}
      </div>

      {addingTo ? (
        <div className="m-4 mb-0 flex items-center gap-3 rounded-xl border border-primary/40 bg-primary/5 p-3">
          <ListPlus className="size-5 shrink-0 text-primary" />
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold">Adicionando ao pedido #{addingTo.number}</p>
            <p className="truncate text-xs text-muted-foreground">
              {addingTo.customerName} · já tem {addingTo.items.reduce((sum, line) => sum + line.quantity, 0)}{" "}
              {addingTo.items.length === 1 && addingTo.items[0].quantity === 1 ? "item" : "itens"} ·{" "}
              {formatCurrencyBRL(addingTo.total)}
            </p>
          </div>
          <Button variant="ghost" size="icon-sm" aria-label="Parar de adicionar ao pedido" onClick={onLeaveAdding}>
            <X />
          </Button>
        </div>
      ) : (
      /* relative: the suggestions list spans both fields. */
      <div className="relative grid grid-cols-2 gap-2 border-b p-4">
        <CustomerAutocomplete
          storeId={storeId}
          name={customerName}
          onNameChange={onCustomerName}
          onPick={(customer) => {
            onCustomerName(customer.name);
            onCustomerPhone(customer.phone);
          }}
          // Keep a phone typed by hand; drop only the one the pick filled.
          onUnpick={(customer) => {
            if (customerPhone === customer.phone) onCustomerPhone("");
          }}
          onClear={() => {
            onCustomerName("");
            onCustomerPhone("");
          }}
          onEnter={() => phoneRef.current?.focus()}
          resetKey={customerKey}
        />
        <div className="relative">
          <Phone className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            ref={phoneRef}
            type="tel"
            inputMode="tel"
            enterKeyHint="done"
            onKeyDown={blurOnEnter}
            value={phone.value}
            onChange={(event) => phone.change(formatPhoneBR(event.target.value))}
            onFocus={phone.focus}
            onBlur={phone.blur}
            placeholder="Celular"
            aria-label="Celular do cliente (opcional)"
            className="h-9 pl-8"
          />
        </div>
      </div>
      )}

      {lines.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 p-8 text-center text-muted-foreground">
          <ReceiptText className="size-10 opacity-40" />
          <p className="text-sm">Toque nos produtos para montar o pedido.</p>
        </div>
      ) : (
        <ul className={cn("divide-y px-4", !inModal && "relative min-h-0 flex-1 overflow-y-auto")}>
          <AnimatePresence initial={false}>
            {lines.map((line) => (
              <motion.li
                key={line.key}
                layout
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: "auto" }}
                exit={{ opacity: 0, height: 0 }}
                className="flex items-center gap-3 py-3"
              >
                {/* The whole description opens the line: change the cheese, a note… without removing it. */}
                <button
                  type="button"
                  onClick={() => onEdit(line.key)}
                  className="group/line -m-1 min-w-0 flex-1 rounded-lg p-1 text-left outline-none transition-colors hover:bg-muted/60 focus-visible:ring-3 focus-visible:ring-ring/50"
                >
                  <span className="flex items-center gap-1.5 text-sm leading-snug font-medium">
                    {/* Read as "Editar Pastel … + Escolha o queijo: Catupiry, 1 × R$ …": tells two lines apart. */}
                    <span className="sr-only">Editar </span>
                    {line.name}
                    <Pencil className="size-3 shrink-0 text-muted-foreground opacity-60 group-hover/line:opacity-100" />
                  </span>
                  {line.addons.length > 0 && (
                    <span className="block text-xs text-muted-foreground">+ {addonLabels(line.addons).join(", ")}</span>
                  )}
                  {line.notes && <span className="block text-xs text-warning italic">“{line.notes}”</span>}
                  <span className="mt-0.5 block text-xs text-muted-foreground tabular-nums">
                    {line.quantity} × {formatCurrencyBRL(unitTotal(line))} ={" "}
                    {lineNet(line) < lineTotal(line) && <s className="mr-1">{formatCurrencyBRL(lineTotal(line))}</s>}
                    <span className="font-semibold text-foreground">{formatCurrencyBRL(lineNet(line))}</span>
                  </span>
                  {line.bundle && line.bundle.off > 0 && (
                    <span className="block text-xs text-destructive tabular-nums">
                      {line.bundle.name} −{formatCurrencyBRL(line.bundle.off)}
                    </span>
                  )}
                  {lineDiscount(line) > 0 && (
                    <span className="block text-xs text-success tabular-nums">
                      Desconto −{formatCurrencyBRL(lineDiscount(line))}
                      {line.discount?.reason && <span className="text-muted-foreground"> · {line.discount.reason}</span>}
                    </span>
                  )}
                </button>
                {onLineDiscount && (
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    className={cn("rounded-full", line.discount ? "text-success" : "text-muted-foreground")}
                    aria-label={line.discount ? `Alterar o desconto de ${line.name}` : `Dar desconto em ${line.name}`}
                    onClick={() => onLineDiscount(line.key)}
                  >
                    <BadgePercent />
                  </Button>
                )}
                <div className="flex items-center rounded-full border">
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    className="rounded-full"
                    aria-label={line.quantity === 1 ? `Remover ${line.name}` : `Diminuir ${line.name}`}
                    onClick={() => onQuantity(line.key, -1)}
                  >
                    {line.quantity === 1 ? <Trash2 className="text-destructive" /> : <Minus />}
                  </Button>
                  <span className="w-6 text-center text-sm font-semibold tabular-nums">{line.quantity}</span>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`Aumentar ${line.name}`}
                    // At the stock limit it stays clickable: the click explains why.
                    aria-disabled={!canIncrease(line.itemId)}
                    className={cn("rounded-full", !canIncrease(line.itemId) && "opacity-50")}
                    onClick={() => onQuantity(line.key, 1)}
                  >
                    <Plus />
                  </Button>
                </div>
              </motion.li>
            ))}
          </AnimatePresence>
        </ul>
      )}

      <div className={cn("flex flex-col gap-3 border-t bg-card p-4", inModal && "tall:sticky tall:bottom-0")}>
        {discounts && lines.length > 0 && (
          <DiscountRows
            discounts={discounts}
            onRemoveCoupon={onRemoveCoupon}
            onRemoveDiscount={onRemoveDiscount}
            onRemoveSurcharge={onRemoveSurcharge}
          />
        )}
        {(onDiscount || onSurcharge) && lines.length > 0 && (
          <div className="grid grid-cols-2 gap-2">
            {onDiscount && (
              <Button
                variant="outline"
                size="sm"
                className={cn("justify-start border-dashed text-muted-foreground", !onSurcharge && "col-span-2")}
                onClick={onDiscount}
              >
                <BadgePercent className="text-primary" />
                {discounts?.coupon || discounts?.manual ? "Alterar desconto" : "Desconto ou cupom"}
              </Button>
            )}
            {onSurcharge && (
              <Button
                variant="outline"
                size="sm"
                className={cn("justify-start border-dashed text-muted-foreground", !onDiscount && "col-span-2")}
                onClick={onSurcharge}
              >
                <CirclePlus className="text-primary" />
                {discounts?.surcharge ? "Alterar adicional" : "Adicional"}
              </Button>
            )}
          </div>
        )}
        <div className="flex items-center justify-between font-semibold">
          <span>{addingTo ? "A adicionar" : "Total"}</span>
          {free ? (
            <span className="text-xl text-success">Cortesia</span>
          ) : (
            <AnimatedPrice value={total} className="text-xl" />
          )}
        </div>
        {free ? (
          <Button size="lg" className="h-12 w-full rounded-xl text-base" loading={sending} disabled={blocked} onClick={onSendFree}>
            <Gift /> Enviar como cortesia
          </Button>
        ) : (
          <>
        {onSendAndCharge && (
          <Button size="lg" className="h-12 w-full rounded-xl text-base" disabled={lines.length === 0 || sending || blocked} onClick={onSendAndCharge}>
            <SmartphoneNfc />{" "}
            {addingTo
              ? "Adicionar e cobrar na maquininha"
              : chargeFirst
                ? "Cobrar na maquininha e enviar"
                : "Enviar e cobrar na maquininha"}
          </Button>
        )}
        {/* Already paid another way: confirmed in a dialog (the method can't change afterwards). */}
        <div className="flex flex-col gap-1.5">
          <span className="text-xs font-medium text-muted-foreground">
            {onSendAndCharge ? "Ou já recebeu? " : ""}
            {addingTo ? "Adicionar pago em" : "Enviar pago em"}
          </span>
          <div className="grid grid-cols-4 gap-1.5" role="group" aria-label={addingTo ? "Adicionar pago em" : "Enviar pago em"}>
            {COUNTER_METHOD_ORDER.map((method) => {
              const { label, icon: Icon } = COUNTER_METHODS[method];
              return (
                <Button
                  key={method}
                  variant="outline"
                  className="h-14 flex-col gap-1 rounded-xl px-1 text-xs"
                  disabled={lines.length === 0 || sending || blocked}
                  onClick={() => onSend(method)}
                >
                  <Icon className="size-5" /> {label}
                </Button>
              );
            })}
          </div>
        </div>
        {/* Unpaid now: a new order asks when (at pickup, or "pagar depois"). */}
        <Button
          variant="ghost"
          className="w-full text-muted-foreground"
          disabled={lines.length === 0 || blocked}
          loading={sending}
          onClick={() => onSend()}
        >
          <Clock /> {addingTo ? "Adicionar e receber depois" : "Enviar e receber depois"}
        </Button>
          </>
        )}
      </div>
    </div>
  );
}
