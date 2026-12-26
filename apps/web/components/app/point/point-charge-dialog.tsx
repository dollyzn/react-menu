"use client";

import { useState } from "react";
import type { AnyPointCharge } from "@react-menu/contracts";
import { ResponsiveModal } from "@/components/app/responsive-modal";
import { useLastValue } from "@/hooks/use-last-value";
import type { PointArea } from "@/redux/features/point/pointApi";
import { ChargeFlow, type ChargeOrder, type Prepare } from "./charge-flow";
import { batchLabel, batchOf, type ChargeBatch } from "./charge-subject";

interface PointChargeDialogProps {
  storeId: string;
  /** The partner area (ADR 0024): the partner's orders, on the machine lent to them. */
  area?: PointArea;
  /** What to charge: this order, `batch`, `prepare` or `resume` (none: closed). */
  order?: ChargeOrder | null;
  /** Several "pagar depois" orders of a customer, on one charge (ADR 0031). */
  batch?: ChargeBatch | null;
  /** The POS ticket: nothing is created until the charge is sent. */
  prepare?: Prepare | null;
  /** A charge already waiting on the machine: open straight on it. */
  resume?: AnyPointCharge | null;
  onClose: () => void;
  /** After the machine approved it. */
  onPaid?: () => void;
}

/**
 * "Cobrar na maquininha" (ADR 0020): picks how, sends the order's total to
 * the store's Mercado Pago Point machine, and follows it until the customer
 * pays, the card is refused or the charge is cancelled.
 */
export function PointChargeDialog({
  storeId,
  area = "store",
  order: current,
  batch: currentBatch,
  prepare: currentPrepare,
  resume,
  onClose,
  onPaid,
}: PointChargeDialogProps) {
  const open = Boolean(current || currentBatch || currentPrepare || resume);
  const given = useLastValue(current ?? null, () => open);
  const givenBatch = useLastValue(currentBatch ?? null, () => open);
  const prepare = useLastValue(currentPrepare ?? null, () => open);
  const resumed = useLastValue(resume ?? null, () => open);
  // A waiting charge says what it is for.
  const order = resumed ? resumed.order : given;
  const batch = resumed ? (resumed.order ? null : batchOf(resumed)) : givenBatch;
  // From the POS ticket: the order the dialog created (for the title).
  const [created, setCreated] = useState<ChargeOrder | null>(null);
  const titled = order ?? created;
  return (
    <ResponsiveModal
      open={open}
      onOpenChange={(next) => !next && onClose()}
      onOpenChangeComplete={(next) => !next && setCreated(null)}
      title={
        batch ? `Cobrar ${batchLabel(batch)}` : titled ? `Cobrar pedido #${titled.number}` : "Cobrar na maquininha"
      }
      description="Envie o valor para a maquininha do Mercado Pago."
      // A stray tap outside must not lose the charge: only its buttons close it.
      dismissible={false}
      // The flow draws its own top (the amount first); the title stays for screen readers.
      hideHeader
      className="sm:max-w-md"
    >
      {(order || batch || prepare) && (
        <ChargeFlow
          key={order?.id ?? batch?.orders.map(({ id }) => id).join() ?? "new"}
          storeId={storeId}
          area={area}
          given={order}
          batch={batch}
          prepare={order || batch ? null : prepare}
          resume={resumed}
          onCreated={setCreated}
          onClose={onClose}
          onPaid={onPaid}
        />
      )}
    </ResponsiveModal>
  );
}
