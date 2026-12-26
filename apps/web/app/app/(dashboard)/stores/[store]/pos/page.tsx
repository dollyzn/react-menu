"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useParams, usePathname, useRouter, useSearchParams } from "next/navigation";
import { AnimatePresence, motion } from "motion/react-sync";
import { toast } from "sonner";
import { ReceiptText } from "lucide-react";
import type { Order, AnyPointCharge, PublicMenuItem } from "@react-menu/contracts";
import { ReceivePaymentDialog } from "@/components/app/payments/receive-payment-dialog";
import { SendUnpaidDialog } from "@/components/app/payments/send-unpaid-dialog";
import { ItemCustomizer } from "@/components/app/item-customizer/item-customizer";
import { AnimatedPrice } from "@/components/app/animated-price";
import { ResponsiveModal } from "@/components/app/responsive-modal";
import { SearchInput } from "@/components/app/search-input";
import { Button } from "@/components/ui/button";
import { useGetPublicMenuQuery } from "@/redux/features/public/publicApi";
import { useGetOrdersQuery } from "@/redux/features/order/orderApi";
import { useGetStoreByIdQuery } from "@/redux/features/store/storeApi";
import { formatCurrencyBRL, formatPhoneBR } from "@/utils/string";
import { useAfterDrawers } from "@/hooks/use-back-to-close";
import { useLastValue } from "@/hooks/use-last-value";
import { PointChargeDialog } from "@/components/app/point/point-charge-dialog";
import { PendingChargesBar } from "@/components/app/point/pending-charges-bar";
import { groupProducts } from "@/components/app/pos/product-groups";
import { useGetPointConfigQuery } from "@/redux/features/point/pointApi";
import { CategoryFilter } from "@/components/app/pos/category-filter";
import { ProductGrid } from "./components/product-grid";
import { Ticket } from "./components/ticket";
import { POS_TOAST, type TicketLine } from "@/components/app/pos/ticket-lines";
import { usePosTicket } from "./components/use-pos-ticket";
import { usePosSend } from "./components/use-pos-send";
import type { TicketDiscounts } from "./components/ticket";
import { DiscountDialog, type DiscountChoice } from "@/components/app/discounts/discount-dialog";
import { lineDiscount, lineGross, linesInput } from "@/components/app/pos/ticket-lines";
import { AdjustmentDialog } from "@/components/app/discounts/adjustment-dialog";
import { useStoreRole } from "@/hooks/use-store-role";
import { formatPercent } from "@/lib/card-fee";
import { attendantAllowance, couponErrorMessage } from "@/lib/discounts";
import { useLazyQuotePosOrderQuery } from "@/redux/features/discount/discountApi";
import { errorCode, getErrorMessage } from "@/utils/get-error-message";

/** Point of sale: staff build an order fast and send it to the kitchen. */
export default function PosPage() {
  const { store: storeId } = useParams<{ store: string }>();
  const { data: store } = useGetStoreByIdQuery(storeId);
  // Read again every minute while on screen: a promotion starting or
  // ending changes prices with no realtime event (ADR 0029).
  const { data: menu, isLoading, refetch: refetchMenu } = useGetPublicMenuQuery(
    { slug: store?.slug, preview: true },
    { skip: !store, pollingInterval: 60_000, skipPollingIfUnfocused: true }
  );
  /**
   * "Adicionar itens" on the orders board opens the POS on an order still in
   * the queue (`?pedido=`): the ticket then adds to it instead of creating
   * one. It comes from today's board (attendants have no order detail).
   */
  const router = useRouter();
  const pathname = usePathname();
  const afterDrawers = useAfterDrawers();
  const orderInUrl = useSearchParams().get("pedido");
  /**
   * Left "adding" with a drawer open (phones: the X on the ticket, the card
   * machine's dialog): it counts at once, the URL follows when they close.
   * Kept while the page lives: an entry under a drawer may still have the order.
   */
  const [left, setLeft] = useState<string | null>(null);
  const addingTo = orderInUrl === left ? null : orderInUrl;
  const { data: todays, refetch: refetchTodays } = useGetOrdersQuery({ storeId }, { skip: !addingTo });
  const target = addingTo ? (todays?.find((order) => order.id === addingTo) ?? null) : null;
  const addTo = target?.status === "received" ? target : null;
  // Opened to add, but the order isn't loaded yet, is gone or the kitchen
  // started it: nothing is sent, so a quick tap never becomes a separate order.
  const blocked = Boolean(addingTo) && !addTo;
  const leaveAdding = () => {
    setLeft(orderInUrl);
    // No navigation to wait for (or to be dropped): the page is the same one.
    afterDrawers(() => window.history.replaceState(null, "", pathname));
  };
  useEffect(() => {
    if (!left) return;
    // Meanwhile a reload must not add again: the entry on screen loses the order
    // too, now and when back lands on another. With the entry's own state the
    // router isn't told, and the drawer keeps its entry.
    const dropOrder = () => {
      if (new URLSearchParams(window.location.search).get("pedido") !== left) return;
      window.history.replaceState(window.history.state, "", window.location.pathname);
    };
    dropOrder();
    window.addEventListener("popstate", dropOrder);
    return () => window.removeEventListener("popstate", dropOrder);
  }, [left]);

  const [query, setQuery] = useState("");
  const [categoryId, setCategoryId] = useState<number | "all">("all");
  /**
   * The customizer: an item to add, or a ticket line to change (its choices,
   * notes or quantity; "Salvar" replaces it). Each opening is a new `session`,
   * so it starts from the line as it is, never from a draft left closing.
   */
  const [picking, setPicking] = useState<{ item: PublicMenuItem; line?: TicketLine; session: number } | null>(null);
  // The customizer stays on screen while its dialog animates closed.
  const pickingShown = useLastValue(picking);
  const sessions = useRef(0);
  const openCustomizer = (item: PublicMenuItem, line?: TicketLine) =>
    setPicking({ item, line, session: ++sessions.current });
  const {
    lines,
    pricedLines,
    setLines,
    customerName,
    setCustomerName,
    customerPhone,
    setCustomerPhone,
    customerKey,
    fillCustomer,
    itemsById,
    inTicket,
    leftFor,
    unitsElsewhere,
    total,
    totals,
    couponMissing,
    couponUncovered,
    discount,
    setDiscount,
    coupon,
    setCoupon,
    surcharge,
    setSurcharge,
    setLineDiscount,
    lineDiscounts,
    couponBase,
    count,
    addToTicket,
    saveLine,
    changeQuantity,
    emptyTicket,
  } = usePosTicket({ storeId, menu, addingToId: addingTo });
  /** What the ticket costs: a new order with its coupon and discount; when adding, its items. */
  const ticketCost = addTo || addingTo ? total : totals.total;

  /**
   * "Desconto ou cupom" (ADR 0029): checked by the API's quote before it
   * shows on the ticket (the coupon's rules, the attendant's limit); the
   * order is priced again when sent.
   */
  const role = useStoreRole(storeId);
  const [discounting, setDiscounting] = useState(false);
  const [quoteTicket] = useLazyQuotePosOrderQuery();
  const applyDiscount = async ({ discount: next, couponCode }: DiscountChoice) => {
    if (!next && !couponCode) {
      setDiscount(null);
      setCoupon(null);
      return null;
    }
    try {
      const quote = await quoteTicket({
        storeId,
        input: {
          lines: linesInput(lines),
          ...(couponCode && { couponCode }),
          ...(next && { discount: next }),
          ...(customerPhone && { phone: customerPhone.replace(/\D/g, "") }),
        },
      }).unwrap();
      setDiscount(next);
      setCoupon(quote.coupon);
      return null;
    } catch (error) {
      return couponErrorMessage(error) ?? getErrorMessage(error, "Não foi possível aplicar o desconto.");
    }
  };
  /**
   * The total changed on sending (409 E_AMOUNT_CHANGED): the coupon's terms
   * are read again with the menu. One that no longer applies leaves the
   * ticket, and the toast says why.
   */
  const refreshCoupon = async () => {
    if (addingTo || !coupon) return;
    const input = {
      lines: linesInput(lines),
      couponCode: coupon.code,
      ...(customerPhone && { phone: customerPhone.replace(/\D/g, "") }),
    };
    try {
      setCoupon((await quoteTicket({ storeId, input }).unwrap()).coupon);
    } catch (error) {
      // Offline or 5xx: the next send tells. Short of its minimum, the
      // ticket keeps it (it says what is missing).
      const refused = couponErrorMessage(error);
      if (!refused || errorCode(error) === "E_COUPON_MIN_SUBTOTAL") return;
      setCoupon(null);
      toast.warning(`Cupom ${coupon.code} removido`, { ...POS_TOAST, description: refused });
    }
  };
  // Memoized: the drawer keeps it with useLastValue, which stores it while
  // rendering; a new object on every render re-rendered forever (React #301)
  // once a discount was on the ticket with the drawer open (phones).
  const { couponDiscount: couponOff, manualDiscount: manualOff, surcharge: surchargeOn } = totals;
  const ticketDiscounts = useMemo<TicketDiscounts | null>(
    () =>
      !addingTo && (discount || coupon || surcharge)
        ? {
            subtotal: total,
            coupon: coupon
              ? { code: coupon.code, off: couponOff, missing: couponMissing, uncovered: couponUncovered }
              : null,
            manual: discount
              ? {
                  off: manualOff,
                  label: discount.type === "percent" ? formatPercent(discount.value) : "",
                  reason: discount.reason ?? null,
                }
              : null,
            surcharge: surcharge
              ? {
                  amount: surchargeOn,
                  label: surcharge.type === "percent" ? formatPercent(surcharge.value) : "",
                  reason: surcharge.reason ?? null,
                }
              : null,
          }
        : null,
    [addingTo, discount, coupon, surcharge, total, couponOff, manualOff, surchargeOn, couponMissing, couponUncovered]
  );
  /**
   * "Adicional" and the discount on one line (ADR 0029): the surcharge has no
   * limit; a line's discount counts in the attendant's limit with the order's
   * and the other lines', which the API checks again on sending.
   */
  const limitPercent = role === "manager" ? null : (store?.attendantDiscountLimit ?? 0);
  const [surcharging, setSurcharging] = useState(false);
  const [discountingLine, setDiscountingLine] = useState<string | null>(null);
  const lineShown = useLastValue(
    discountingLine ? (pricedLines.find((line) => line.key === discountingLine) ?? null) : null,
    () => discountingLine !== null
  );
  const lineAllowance = (line: TicketLine | null) => {
    if (limitPercent === null || !line) return null;
    const others = lineDiscounts - lineDiscount(line) + totals.manualDiscount;
    return Math.max(0, attendantAllowance(total + lineDiscounts, limitPercent) - others);
  };
  const [ticketOpen, setTicketOpen] = useState(false);
  // Mercado Pago Point: a machine on lets the ticket be charged right after it is sent.
  const { data: point } = useGetPointConfigQuery(storeId);
  const canCharge = Boolean(point?.available && point.terminals.length > 0);
  /** A charge already on the machine, opened from the "Na maquininha" bar. */
  const [resuming, setResuming] = useState<AnyPointCharge | null>(null);

  const categories = menu?.categories ?? [];
  const totalItems = categories.reduce((sum, category) => sum + category.items.length, 0);

  // Grouped by category, so "Tudo" reads as sections instead of one long grid.
  const groups = useMemo(() => groupProducts(menu?.categories ?? [], query, categoryId), [menu, query, categoryId]);
  const items = groups.flatMap((group) => group.items);

  // Kept while the dialog closes: saving changes the ticket, the dialog shouldn't.
  const chosenElsewhere = useLastValue(
    picking ? unitsElsewhere(picking.item.id, picking.line?.key) : 0,
    () => picking !== null
  );

  const quickAdd = (item: PublicMenuItem) => {
    if (item.addons.length > 0 || item.optionGroups.length > 0) return openCustomizer(item);
    addToTicket({
      itemId: item.id,
      name: item.name,
      photoUrl: item.photoUrl,
      unitPrice: item.price,
      addons: [],
      notes: "",
      quantity: 1,
    });
  };

  /** Opens a ticket line in the customizer, with its picks; "Salvar" replaces it in place. */
  const editLine = (key: string) => {
    const line = lines.find((candidate) => candidate.key === key);
    if (!line) return;
    const item = itemsById.get(line.itemId);
    if (!item) {
      toast.info(`${line.name} saiu do cardápio: remova a linha e escolha outro item.`, POS_TOAST);
      return;
    }
    openCustomizer(item, line);
  };

  const clearTicket = () => {
    const previous = lines;
    setLines([]);
    // On phones the ticket is a drawer: an empty one has nothing left to do.
    setTicketOpen(false);
    toast("Comanda limpa", { ...POS_TOAST, action: { label: "Desfazer", onClick: () => setLines(previous) } });
  };

  // Enter in the search adds the product when only one matches.
  const addSingleResult = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== "Enter" || items.length !== 1 || !items[0].isAvailable || leftFor(items[0].id) === 0) return;
    event.preventDefault();
    quickAdd(items[0]);
    setQuery("");
  };

  /** Leaves "adding": the ticket stays, as a new order to the same customer. */
  const startNew = (order: Order | null) => {
    // From the "já entrou em preparo" toast, on another page: the ticket is gone, the POS opens.
    if (window.location.pathname !== pathname) return router.push(pathname);
    if (order) {
      fillCustomer(order.customerName, order.customerPhone ? formatPhoneBR(order.customerPhone) : "");
    }
    leaveAdding();
  };

  const {
    sending,
    send,
    sendFree,
    onSend,
    sendAndCharge,
    paying,
    unpaid,
    chargingTicket,
    closeChargingTicket,
  } = usePosSend({
    storeId,
    ticket: {
      lines,
      customerName,
      customerPhone,
      total: ticketCost,
      count,
      emptyTicket,
      clearLines: () => setLines([]),
      // A coupon short of its minimum, or without its items, stays on the ticket but doesn't go.
      couponCode: coupon && !couponMissing && !couponUncovered ? coupon.code : null,
      discount,
      surcharge,
    },
    addTo,
    blocked,
    leaveAdding,
    startNew,
    refetchTodays,
    refetchMenu: () => {
      void refreshCoupon();
      return refetchMenu();
    },
    closeTicket: () => setTicketOpen(false),
  });

  // The drawer keeps showing the ticket while it slides down after "Limpar"
  // or "Enviar" (both empty it at once).
  const drawerLines = useLastValue(pricedLines, () => ticketOpen);
  const drawerCustomerName = useLastValue(customerName, () => ticketOpen);
  const drawerCustomerPhone = useLastValue(customerPhone, () => ticketOpen);
  const drawerTotal = useLastValue(ticketCost, () => ticketOpen);
  const drawerDiscounts = useLastValue(ticketDiscounts, () => ticketOpen);
  // Applying sets the coupon as the dialog closes: it keeps what it showed.
  const discountTerms = useMemo(() => ({ discount, coupon }), [discount, coupon]);
  const discountShown = useLastValue(discountTerms, () => discounting);

  const ticketProps = {
    storeId,
    lines: pricedLines,
    count,
    total: ticketCost,
    discounts: ticketDiscounts,
    onDiscount: addingTo ? undefined : () => setDiscounting(true),
    onRemoveCoupon: () => setCoupon(null),
    onRemoveDiscount: () => setDiscount(null),
    onSurcharge: addingTo ? undefined : () => setSurcharging(true),
    onRemoveSurcharge: () => setSurcharge(null),
    onLineDiscount: addingTo ? undefined : setDiscountingLine,
    onSendFree: () => void sendFree(),
    customerName,
    customerPhone,
    customerKey,
    onCustomerName: setCustomerName,
    onCustomerPhone: setCustomerPhone,
    onQuantity: changeQuantity,
    onEdit: editLine,
    canIncrease: (itemId: string) => leftFor(itemId) !== 0,
    onClear: clearTicket,
    onSend,
    onSendAndCharge: canCharge ? sendAndCharge : undefined,
    // The store sends a machine order to the kitchen only once it is approved.
    chargeFirst: Boolean(point?.kitchenAfterPayment) && !addTo,
    sending,
    blocked,
    addingTo: addTo,
    onLeaveAdding: leaveAdding,
  };

  return (
    <div data-workspace className="grid min-h-[calc(100svh-3rem)] grid-cols-1 lg:h-[calc(100svh-3rem)] lg:grid-cols-[1fr_400px] lg:overflow-hidden">
      <section aria-label="Produtos" className="relative isolate flex min-w-0 min-h-0 flex-col lg:overflow-y-auto">
        <div className="sticky top-12 z-10 flex flex-col gap-2 border-b bg-background/90 p-4 pb-3 backdrop-blur-md lg:top-0">
          {blocked && (
            <div role="status" className="flex items-center gap-3 rounded-xl border border-warning/40 bg-warning/10 px-3 py-2 text-sm">
              <span className="flex-1">
                {!todays
                  ? "Carregando o pedido…"
                  : target
                    ? `O pedido #${target.number} já entrou em preparo: não dá mais para adicionar.`
                    : "Este pedido não está mais no quadro de hoje."}
              </span>
              {todays && (
                <Button variant="outline" size="sm" onClick={() => startNew(target)}>
                  Lançar como pedido novo
                </Button>
              )}
            </div>
          )}
          <PendingChargesBar
            storeId={storeId}
            onOpen={setResuming}
          />
          <SearchInput
            value={query}
            onValueChange={setQuery}
            onKeyDown={addSingleResult}
            placeholder="Buscar produto"
            aria-label="Buscar produto"
            className="h-10 rounded-xl"
          />
          <CategoryFilter
            categories={categories}
            totalItems={totalItems}
            value={categoryId}
            onChange={setCategoryId}
          />
        </div>

        <div className="flex-1 p-4">
          <ProductGrid
            loading={isLoading || !menu}
            groups={groups}
            query={query}
            showHeadings={categoryId === "all" || Boolean(query)}
            quantityOf={(itemId) => inTicket.get(itemId) ?? 0}
            leftFor={leftFor}
            onAdd={quickAdd}
            onClearQuery={() => setQuery("")}
          />
        </div>

        {/* Sticky in the products column, not fixed: it spans the page beside the sidebar. */}
        <AnimatePresence>
          {count > 0 && (
            <motion.div
              initial={{ y: 96 }}
              animate={{ y: 0 }}
              exit={{ y: 96 }}
              className="sticky bottom-0 z-20 p-3 lg:hidden"
            >
              <Button size="lg" className="h-14 w-full justify-between rounded-2xl text-base shadow-xl" onClick={() => setTicketOpen(true)}>
                <span className="flex items-center gap-2">
                  <ReceiptText className="size-5" /> Comanda ({count})
                </span>
                <AnimatedPrice value={ticketCost} className="font-semibold" />
              </Button>
            </motion.div>
          )}
        </AnimatePresence>
      </section>

      <aside className="hidden min-h-0 border-l bg-card lg:flex lg:flex-col" aria-label="Comanda">
        <Ticket {...ticketProps} />
      </aside>

      <ResponsiveModal open={ticketOpen} onOpenChange={setTicketOpen} title="Comanda" hideHeader>
        <Ticket
          {...ticketProps}
          lines={drawerLines}
          count={drawerLines.reduce((sum, line) => sum + line.quantity, 0)}
          total={drawerTotal}
          discounts={drawerDiscounts}
          customerName={drawerCustomerName}
          customerPhone={drawerCustomerPhone}
          inModal
        />
      </ResponsiveModal>

      <ResponsiveModal
        open={Boolean(picking)}
        onOpenChange={(open) => !open && setPicking(null)}
        title={pickingShown?.item.name ?? ""}
        hideHeader
        className="sm:max-w-md"
      >
        {pickingShown && (
          <ItemCustomizer
            key={pickingShown.session}
            item={pickingShown.item}
            ctaLabel={pickingShown.line ? "Salvar" : "Adicionar"}
            initial={pickingShown.line}
            alreadyChosen={chosenElsewhere}
            onAdd={(line) => {
              if (pickingShown.line) saveLine(pickingShown.line.key, line);
              else addToTicket(line);
              setPicking(null);
            }}
          />
        )}
      </ResponsiveModal>

      <SendUnpaidDialog
        storeId={storeId}
        open={unpaid.open}
        onClose={unpaid.close}
        badge={`Novo pedido · ${unpaid.count} ${unpaid.count === 1 ? "item" : "itens"}`}
        total={unpaid.total}
        name={customerName}
        phone={customerPhone || null}
        busy={sending}
        error={unpaid.error}
        onConfirm={(confirm) => void unpaid.confirm(confirm)}
      />

      <ReceivePaymentDialog
        open={paying.open}
        onClose={paying.close}
        title={addTo ? `Adicionar ao pedido #${addTo.number}` : "Enviar o pedido pago"}
        badge={`${addTo ? `Pedido #${addTo.number} · ${addTo.customerName}` : "Novo pedido"} · ${paying.count} ${paying.count === 1 ? "item" : "itens"}${paying.owed > 0 ? ` · inclui ${formatCurrencyBRL(paying.owed)} que faltava` : ""}`}
        total={paying.total}
        verb={addTo ? "Adicionar" : "Enviar"}
        canCharge={false}
        initial={paying.method}
        busy={sending}
        error={null}
        onConfirm={(choice) => choice !== "machine" && void send(choice)}
      />

      <DiscountDialog
        open={discounting}
        onOpenChange={setDiscounting}
        title="Desconto ou cupom"
        description="Vale para este pedido. O cupom sai primeiro; o desconto, do que sobrar."
        subtotal={total}
        initial={{ discount: discountShown.discount, couponCode: discountShown.coupon?.code ?? null }}
        coupon={discountShown.coupon}
        allowCoupon
        limitPercent={limitPercent}
        given={lineDiscounts}
        couponBase={couponBase}
        surcharge={totals.surcharge}
        onApply={applyDiscount}
      />

      <AdjustmentDialog
        open={surcharging}
        onOpenChange={setSurcharging}
        kind="surcharge"
        title="Adicional"
        description="Um valor a mais neste pedido: embalagem, taxa de serviço, um item fora do cardápio."
        base={total}
        baseLabel="Pedido"
        before={totals.total - totals.surcharge}
        initial={surcharge}
        onApply={(next) => {
          setSurcharge(next);
          return null;
        }}
      />

      <AdjustmentDialog
        open={discountingLine !== null}
        onOpenChange={(open) => !open && setDiscountingLine(null)}
        kind="discount"
        title={lineShown ? `Desconto em ${lineShown.name}` : "Desconto no item"}
        description="Só nesta linha da comanda. Aparece no pedido e no relatório."
        base={lineShown ? lineGross(lineShown) : 0}
        baseLabel={lineShown ? `${lineShown.quantity} × ${lineShown.name}` : "Item"}
        before={lineShown ? lineGross(lineShown) : 0}
        initial={lineShown?.discount ?? null}
        allowance={lineAllowance(lineShown)}
        limitPercent={limitPercent}
        onApply={(next) => {
          if (discountingLine) setLineDiscount(discountingLine, next);
          return null;
        }}
      />

      <PointChargeDialog
        storeId={storeId}
        prepare={resuming ? null : chargingTicket}
        resume={resuming}
        onClose={() => {
          closeChargingTicket();
          setResuming(null);
        }}
      />
    </div>
  );
}
