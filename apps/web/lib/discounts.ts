import type {
  CouponTerms,
  DiscountStatus,
  DiscountType,
  ManualDiscountInput,
} from "@react-menu/contracts";
import { formatCurrencyBRL } from "@/utils/string";
import { formatPercent } from "@/lib/card-fee";

/**
 * Discounts as the screens show and preview them (ADR 0029). The math
 * mirrors the API (`#discounts/coupons`, `#discounts/manual`), which prices
 * the order and refuses a total that differs (409 `E_AMOUNT_CHANGED`).
 */

const cents = (value: number) => Math.round(value * 100);

/**
 * What a coupon counts on (`eligible`: the lines of the items or categories
 * it covers, after their promotions and discounts, or `subtotal` when it
 * covers the whole order) and whether a line is covered at all (`covers`;
 * the API refuses a coupon for some items without one). Mirrors the API's
 * `couponBase`.
 */
export function couponEligible(
  coupon: Pick<CouponTerms, "scoped" | "itemIds" | "categoryIds">,
  lines: { itemId: string; categoryId: number | undefined; total: number }[],
  subtotal: number
) {
  if (!coupon.scoped) return { eligible: subtotal, covers: true };
  const covered = lines.filter(
    (line) =>
      coupon.itemIds.includes(line.itemId) ||
      (line.categoryId !== undefined && coupon.categoryIds.includes(line.categoryId))
  );
  return {
    eligible: Math.round(covered.reduce((sum, line) => sum + line.total, 0) * 100) / 100,
    covers: covered.length > 0,
  };
}

/** What a coupon takes off `subtotal`: percent capped by `maxDiscount`, never more than the subtotal. */
export function couponDiscount(coupon: Pick<CouponTerms, "discountType" | "value" | "maxDiscount">, subtotal: number) {
  let off = coupon.discountType === "percent" ? Math.round((cents(subtotal) * coupon.value) / 100) : cents(coupon.value);
  if (coupon.maxDiscount !== null) off = Math.min(off, cents(coupon.maxDiscount));
  return Math.min(off, Math.max(0, cents(subtotal))) / 100;
}

/** What a discount given by hand takes off `base` (what is left after the coupon). */
export function manualDiscountAmount(input: Pick<ManualDiscountInput, "type" | "value">, base: number) {
  const off = input.type === "percent" ? Math.round((cents(base) * input.value) / 100) : cents(input.value);
  return Math.min(Math.max(0, off), Math.max(0, cents(base))) / 100;
}

/** A surcharge given by hand ("Adicional"): a percent of `base` (the subtotal) or an amount. */
export function surchargeAmount(input: Pick<ManualDiscountInput, "type" | "value">, base: number) {
  const value = input.type === "percent" ? Math.round((cents(base) * input.value) / 100) : cents(input.value);
  return Math.max(0, value) / 100;
}

/** The coupon off the subtotal, then the manual discount off what is left, then the surcharge on top. */
export function orderTotals(subtotal: number, couponOff: number, manualOff: number, surcharge = 0) {
  const coupon = Math.min(cents(couponOff), cents(subtotal));
  const manual = Math.min(cents(manualOff), cents(subtotal) - coupon);
  const extra = Math.max(0, cents(surcharge));
  return {
    subtotal,
    couponDiscount: coupon / 100,
    manualDiscount: manual / 100,
    surcharge: extra / 100,
    total: (cents(subtotal) - coupon - manual + extra) / 100,
  };
}

/** The most an attendant may give by hand on `subtotal` (null: no limit, a manager). */
export function attendantAllowance(subtotal: number, limitPercent: number) {
  return Math.floor(cents(subtotal) * limitPercent) / 10000;
}

/** "20%" / "R$ 5,00". */
export function discountValueLabel(type: DiscountType, value: number) {
  return type === "percent" ? formatPercent(value) : formatCurrencyBRL(value);
}

/** A coupon in one line: "20% de desconto (até R$ 15,00) em alguns itens · pedidos a partir de R$ 40,00". */
export function couponSummary(
  coupon: Pick<CouponTerms, "discountType" | "value" | "maxDiscount" | "minSubtotal"> & { scoped?: boolean }
) {
  const scoped = Boolean(coupon.scoped);
  const parts = [
    `${discountValueLabel(coupon.discountType, coupon.value)} de desconto` +
      (coupon.maxDiscount !== null && coupon.discountType === "percent"
        ? ` (até ${formatCurrencyBRL(coupon.maxDiscount)})`
        : "") +
      (scoped ? " em alguns itens" : ""),
  ];
  if (coupon.minSubtotal) parts.push(`pedidos a partir de ${formatCurrencyBRL(coupon.minSubtotal)}`);
  return parts.join(" · ");
}

export const DISCOUNT_STATUS_LABELS: Record<DiscountStatus, string> = {
  active: "Ativa",
  scheduled: "Agendada",
  paused: "Pausada",
  ended: "Encerrada",
};

/** Coupons are masculine in Portuguese. */
export const COUPON_STATUS_LABELS: Record<DiscountStatus, string> = {
  active: "Ativo",
  scheduled: "Agendado",
  paused: "Pausado",
  ended: "Encerrado",
};

/** Badge colors per status (status tokens, never raw palette classes). */
export const DISCOUNT_STATUS_CLASS: Record<DiscountStatus, string> = {
  active: "bg-success/10 text-success",
  scheduled: "bg-primary/10 text-primary",
  paused: "bg-warning/10 text-warning",
  ended: "bg-muted text-muted-foreground",
};

/** Quick reasons for a discount given by hand (the POS and the board). */
export const DISCOUNT_REASONS = ["Cliente fiel", "Cortesia", "Pedido com problema", "Funcionário", "Erro de cobrança"];

/** Quick reasons for a surcharge ("Adicional"). */
export const SURCHARGE_REASONS = ["Embalagem", "Taxa de serviço", "Item fora do cardápio"];

/** The coupon codes the API refuses, in the customer's words. */
export function couponErrorMessage(error: unknown) {
  // The API's errors carry their text in `error` (`app/exceptions/handler.ts`).
  const data = (
    error as { data?: { code?: string; error?: string; message?: string; details?: { missing?: number } } } | undefined
  )?.data;
  if (!data?.code?.startsWith("E_COUPON")) return null;
  if (data.code === "E_COUPON_MIN_SUBTOTAL" && typeof data.details?.missing === "number") {
    return `Faltam ${formatCurrencyBRL(data.details.missing)} para usar este cupom.`;
  }
  return data.error ?? data.message ?? "Este cupom não vale para este pedido.";
}

/** Codes as the API keeps them: capitals, letters, digits, - and _. */
export const normalizeCouponCode = (value: string) =>
  value
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, "");
