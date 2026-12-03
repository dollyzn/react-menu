import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import type { PublicMenu } from "@react-menu/contracts";
import { rebuildLine, type CustomizedLine } from "@/app/(menu)/_components/item-detail";
import { useHydrated } from "@/hooks/use-hydrated";
import { randomId } from "@/lib/idempotency";
import { readTicket, saveTicket } from "@/lib/pos-ticket-storage";
import { unitsLeft } from "@/lib/stock";
import { POS_TOAST, sameLine, ticketTotal, type TicketLine } from "@/components/app/pos/ticket-lines";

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
  const [lines, setLines] = useState<TicketLine[]>([]);
  const [customerName, setCustomerName] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  /** No lines, no customer: after the ticket went, or "Limpar". */
  const emptyTicket = () => {
    setLines([]);
    setCustomerName("");
    setCustomerPhone("");
  };

  const inTicket = useMemo(() => {
    const counts = new Map<string, number>();
    for (const line of lines) counts.set(line.itemId, (counts.get(line.itemId) ?? 0) + line.quantity);
    return counts;
  }, [lines]);

  const itemsById = useMemo(
    () => new Map((menu?.categories ?? []).flatMap((category) => category.items).map((item) => [item.id, item])),
    [menu]
  );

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
  }, [recovered]);
  useEffect(() => {
    // Not before restoring (the empty first render would erase what was
    // kept), and not while adding to an order (that ticket is the order's).
    if (restoredFor !== storeId || addingToId || keptAside) return;
    saveTicket(storeId, { lines, customerName, customerPhone });
  }, [restoredFor, storeId, lines, customerName, customerPhone, addingToId, keptAside]);

  /** Units the stock still allows for an item, after what the ticket holds (null = no limit). */
  const leftFor = (itemId: string) => unitsLeft(itemsById.get(itemId)?.stockLeft ?? null, inTicket.get(itemId) ?? 0);

  /** Units of an item in the ticket, but for the line being edited (it doesn't count against itself). */
  const unitsElsewhere = (itemId: string, exceptKey?: string) =>
    lines.reduce((sum, line) => (line.itemId === itemId && line.key !== exceptKey ? sum + line.quantity : sum), 0);

  const total = ticketTotal(lines);
  const count = lines.reduce((sum, line) => sum + line.quantity, 0);

  const addToTicket = (line: CustomizedLine) => {
    setLines((current) => {
      const same = current.find(
        (l) => l.itemId === line.itemId && !l.notes && !line.notes && l.addons.length === 0 && line.addons.length === 0
      );
      if (same) return current.map((l) => (l === same ? { ...l, quantity: l.quantity + line.quantity } : l));
      return [...current, { ...line, key: randomId() }];
    });
  };

  /**
   * The edited line takes its place; if it now matches another line (same
   * picks and notes), the two become one, like adding the same item twice.
   */
  const saveLine = (key: string, changed: CustomizedLine) =>
    setLines((current) => {
      const twin = current.find((candidate) => candidate.key !== key && sameLine(candidate, changed));
      if (!twin) return current.map((candidate) => (candidate.key === key ? { ...changed, key } : candidate));
      return current
        .filter((candidate) => candidate.key !== key)
        .map((candidate) =>
          candidate === twin ? { ...candidate, quantity: candidate.quantity + changed.quantity } : candidate
        );
    });

  const changeQuantity = (key: string, delta: number) => {
    const line = lines.find((candidate) => candidate.key === key);
    if (delta > 0 && line && leftFor(line.itemId) === 0) {
      const held = inTicket.get(line.itemId) ?? 0;
      // The stock may have dropped below what the ticket holds (a sale elsewhere).
      const stock = itemsById.get(line.itemId)?.stockLeft ?? held;
      toast.info(
        `Só tem ${stock} ${line.name} no estoque: a comanda já tem ${held > stock ? held : "todas"}.`,
        { ...POS_TOAST, id: "stock-limit" }
      );
      return;
    }
    setLines((current) =>
      current
        .map((line) => (line.key === key ? { ...line, quantity: line.quantity + delta } : line))
        .filter((line) => line.quantity > 0)
    );
  };

  return {
    lines,
    setLines,
    customerName,
    setCustomerName,
    customerPhone,
    setCustomerPhone,
    itemsById,
    inTicket,
    leftFor,
    unitsElsewhere,
    total,
    count,
    addToTicket,
    saveLine,
    changeQuantity,
    emptyTicket,
  };
}
