import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import type { CouponTerms, ManualDiscountInput, PublicMenu } from "@react-menu/contracts";
import { couponDiscount, manualDiscountAmount, orderTotals, surchargeAmount } from "@/lib/discounts";
import { rebuildLine, repriceLine, type CustomizedLine } from "@/lib/item-customization";
import { useHydrated } from "@/hooks/use-hydrated";
import { readTicket, saveTicket } from "@/lib/pos-ticket-storage";
import {
  lineNet,
  POS_TOAST,
  sameLine,
  ticketLineDiscounts,
  ticketTotal,
  type TicketLine,
} from "@/components/app/pos/ticket-lines";
import { applyBundles } from "@/lib/bundles";
import { couponEligible } from "@/lib/discounts";
import { useTicketLines } from "@/components/app/pos/use-ticket-lines";

/**
 * The POS ticket's state: its lines and customer, kept per store across
 * reloads, and what the stock still allows. Sending it is the page's.
 */
export function usePosTicket({
  storeId,
  menu,
  addingToId,
}: {
  storeId: string;
  menu: PublicMenu | undefined;
  /** `?pedido=`: adding to an order, whose ticket is never saved nor restored. */
  addingToId: string | null;
}) {
  const [customerName, setCustomerName] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  /** Changes whenever the customer is reset or filled here: the fields drop what is being typed. */
  const [customerKey, setCustomerKey] = useState(0);
  /** A discount by hand and a coupon (checked by the API when applied; ADR 0029). Not when adding to an order. */
  const [discount, setDiscount] = useState<ManualDiscountInput | null>(null);
  const [coupon, setCoupon] = useState<CouponTerms | null>(null);
  /** A value added by hand ("Adicional": packaging, a service fee). Not when adding to an order. */
  const [surcharge, setSurcharge] = useState<ManualDiscountInput | null>(null);

  const itemsById = useMemo(
    () => new Map((menu?.categories ?? []).flatMap((category) => category.items).map((item) => [item.id, item])),
    [menu]
  );
  /** Each item's category, for coupons that cover some categories. */
  const categoryOf = useMemo(
    () =>
      new Map((menu?.categories ?? []).flatMap((category) => category.items.map((item) => [item.id, category.id]))),
    [menu]
  );
  const { lines, setLines, inTicket, leftFor, count, addToTicket, changeQuantity } = useTicketLines({
    stockOf: (itemId) => itemsById.get(itemId)?.stockLeft ?? null,
    onLimit: (line, held) => {
      // The stock may have dropped below what the ticket holds (a sale elsewhere).
      const stock = itemsById.get(line.itemId)?.stockLeft ?? held;
      toast.info(`Só tem ${stock} ${line.name} no estoque: a comanda já tem ${held > stock ? held : "todas"}.`, {
        ...POS_TOAST,
        id: "stock-limit",
      });
    },
  });
  /**
   * Prices follow the menu: when it is read again (every minute, or after
   * the API refused a total) a promotion that started or ended reprices
   * the lines, so the ticket shows what the API will charge. Only prices
   * change: picks stay as the customer asked, and a line whose item or pick
   * can't be sold now stays as it was (sending says why).
   */
  const [pricedWith, setPricedWith] = useState(menu);
  if (menu !== pricedWith) {
    setPricedWith(menu);
    if (menu && pricedWith && lines.length > 0) {
      const repriced = lines.map((line) => {
        const item = itemsById.get(line.itemId);
        return item ? repriceLine(item, line) : line;
      });
      const changed = repriced.some(
        (line, index) =>
          line.unitPrice !== lines[index].unitPrice ||
          line.addons.some((addon, at) => addon.price !== lines[index].addons[at]?.price)
      );
      if (changed) setLines(repriced);
    }
  }

  /** No lines, no customer: after the ticket went, or "Limpar". */
  const emptyTicket = useCallback(() => {
    setLines([]);
    setCustomerName("");
    setCustomerPhone("");
    setCustomerKey((key) => key + 1);
    setDiscount(null);
    setCoupon(null);
    setSurcharge(null);
  }, [setLines]);

  /**
   * The ticket survives a reload or a trip to another screen: restored once
   * the page is hydrated and the menu is here (lines of items no longer on it
   * are left out, prices are today's), saved on every change, gone once sent
   * or cleared. Restored while rendering (React's "adjust state" pattern), so
   * nothing flashes empty first.
   */
  const hydrated = useHydrated();
  const [restoredFor, setRestoredFor] = useState<string | null>(null);
  /** What came back, for the "Comanda recuperada" toast. */
  const [recovered, setRecovered] = useState<{ units: number; dropped: number } | null>(null);
  /**
   * A ticket was already on screen (left "adding" with its lines, as a new
   * order) while another was kept: the kept one waits, unsaved over, until
   * this one goes.
   */
  const [keptAside, setKeptAside] = useState(false);
  const restoreKept = () => {
    const saved = readTicket(storeId);
    if (!saved) return;
    const kept = saved.lines.flatMap((line) => {
      const item = itemsById.get(line.itemId);
      const rebuilt = item ? rebuildLine(item, line) : null;
      return rebuilt ? [rebuilt] : [];
    });
    if (kept.length === 0 && !saved.customerName) return;
    setLines(kept);
    setCustomerName(saved.customerName);
    setCustomerPhone(saved.customerPhone);
    setCustomerKey((key) => key + 1);
    setRecovered({
      units: kept.reduce((sum, line) => sum + line.quantity, 0),
      dropped: saved.lines.length - kept.length,
    });
  };
  // Never while adding to an order: a ticket kept for another customer must
  // not go into it.
  if (hydrated && menu && !addingToId && restoredFor !== storeId) {
    setRestoredFor(storeId);
    if (lines.length === 0) restoreKept();
    else if (readTicket(storeId)) setKeptAside(true);
  }
  if (keptAside && !addingToId && lines.length === 0) {
    setKeptAside(false);
    restoreKept();
  }
  useEffect(() => {
    if (!recovered || (recovered.units === 0 && recovered.dropped === 0)) return;
    const { units, dropped } = recovered;
    toast("Comanda recuperada", {
      ...POS_TOAST,
      id: "ticket-restored",
      description:
        `${units} ${units === 1 ? "item" : "itens"} de antes` +
        (dropped > 0 ? ` · ${dropped} ${dropped === 1 ? "saiu" : "saíram"} (fora do cardápio agora)` : ""),
      action: { label: "Limpar", onClick: emptyTicket },
    });
  }, [recovered, emptyTicket]);
  useEffect(() => {
    // Not before restoring (the empty first render would erase what was
    // kept), and not while adding to an order (that ticket is the order's).
    if (restoredFor !== storeId || addingToId || keptAside) return;
    saveTicket(storeId, { lines, customerName, customerPhone });
  }, [restoredFor, storeId, lines, customerName, customerPhone, addingToId, keptAside]);

  /** Units of an item in the ticket, but for the line being edited (it doesn't count against itself). */
  const unitsElsewhere = (itemId: string, exceptKey?: string) =>
    lines.reduce((sum, line) => (line.itemId === itemId && line.key !== exceptKey ? sum + line.quantity : sum), 0);

  /**
   * The edited line takes its place (keeping its discount); if it now
   * matches another line (same picks, notes and discount), the two become
   * one, like adding the same item twice.
   */
  const saveLine = (key: string, edited: CustomizedLine) =>
    setLines((current) => {
      const changed = { ...edited, discount: current.find((candidate) => candidate.key === key)?.discount ?? null };
      const twin = current.find((candidate) => candidate.key !== key && sameLine(candidate, changed));
      if (!twin) return current.map((candidate) => (candidate.key === key ? { ...changed, key } : candidate));
      return current
        .filter((candidate) => candidate.key !== key)
        .map((candidate) =>
          candidate === twin ? { ...candidate, quantity: candidate.quantity + changed.quantity } : candidate
        );
    });

  /** A discount on one line (null takes it off); new orders only. */
  const setLineDiscount = (key: string, next: ManualDiscountInput | null) =>
    setLines((current) => current.map((line) => (line.key === key ? { ...line, discount: next } : line)));
  // Adding to an order takes no discounts on its lines (the API prices them as sold).
  if (addingToId && lines.some((line) => line.discount)) {
    setLines(lines.map((line) => (line.discount ? { ...line, discount: null } : line)));
  }

  /**
   * The lines as the API will price them: "Leve N, pague M" across the
   * ticket (a line it takes goes at the list price, the free units off;
   * when adding to an order, among the added lines, as the API counts them).
   */
  const pricedLines: TicketLine[] = useMemo(() => {
    const results = applyBundles(
      lines.map((line) => {
        const item = itemsById.get(line.itemId);
        return {
          listPrice: item?.listPrice ?? item?.price ?? line.unitPrice,
          unitPrice: line.unitPrice,
          quantity: line.quantity,
          bundles: item?.bundles ?? [],
        };
      })
    );
    return lines.map((line, index) => {
      const result = results[index];
      if (!result) return line;
      const item = itemsById.get(line.itemId);
      return {
        ...line,
        unitPrice: item?.listPrice ?? item?.price ?? line.unitPrice,
        bundle: { name: result.bundle.name, off: result.discount },
      };
    });
  }, [lines, itemsById]);
  const total = ticketTotal(pricedLines);

  /**
   * The ticket's money, as the API will price it: the lines after their
   * discounts are the subtotal; the coupon off it (only from its minimum
   * on), then the discount by hand off the rest, then the surcharge on top.
   */
  const discounted = !addingToId && (discount || coupon);
  const couponMissing = coupon?.minSubtotal && total < coupon.minSubtotal ? coupon.minSubtotal - total : 0;
  // A coupon for some items counts only their lines; with none of them it waits on the ticket.
  const couponScope = coupon
    ? couponEligible(
        coupon,
        pricedLines.map((line) => ({ itemId: line.itemId, categoryId: categoryOf.get(line.itemId), total: lineNet(line) })),
        total
      )
    : null;
  const couponBase = couponScope?.eligible ?? 0;
  const couponUncovered = Boolean(couponScope && !couponScope.covers);
  const couponOff =
    discounted && coupon && !couponMissing && !couponUncovered ? couponDiscount(coupon, couponBase) : 0;
  const manualOff = discounted && discount ? manualDiscountAmount(discount, total - couponOff) : 0;
  const surchargeOn = !addingToId && surcharge ? surchargeAmount(surcharge, total) : 0;
  const totals = orderTotals(total, couponOff, manualOff, surchargeOn);
  /** What the lines' discounts took off, together. */
  const lineDiscounts = ticketLineDiscounts(pricedLines);

  return {
    lines,
    /** The lines with "Leve N, pague M" worked out: what the ticket shows. */
    pricedLines,
    setLines,
    customerName,
    setCustomerName,
    customerPhone,
    setCustomerPhone,
    customerKey,
    /** Fills the customer from elsewhere (an order): replaces what is being typed. */
    fillCustomer(name: string, phone: string) {
      setCustomerName(name);
      setCustomerPhone(phone);
      setCustomerKey((key) => key + 1);
    },
    itemsById,
    inTicket,
    leftFor,
    unitsElsewhere,
    /** The items (what the ticket adds to an order, or the subtotal of a new one). */
    total,
    /** A new order's money with its coupon and discount. */
    totals,
    couponMissing,
    /** A coupon for some items with none of them on the ticket: it stays shown but doesn't go. */
    couponUncovered,
    discount: addingToId ? null : discount,
    setDiscount,
    coupon: addingToId ? null : coupon,
    setCoupon,
    surcharge: addingToId ? null : surcharge,
    setSurcharge,
    setLineDiscount,
    lineDiscounts,
    /** What the applied coupon counts on (its items' lines, or the subtotal). */
    couponBase,
    count,
    addToTicket,
    saveLine,
    changeQuantity,
    emptyTicket,
  };
}
