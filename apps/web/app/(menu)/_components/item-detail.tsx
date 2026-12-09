"use client";

import type { PublicMenuItem } from "@react-menu/contracts";
import { ResponsiveModal } from "@/components/app/responsive-modal";
import { ItemCustomizer } from "@/components/app/item-customizer/item-customizer";
import { useAppDispatch, useAppSelector } from "@/redux/hooks";
import { addLine } from "@/redux/slices/cart";
import { useLastValue } from "@/hooks/use-last-value";

interface ItemDetailProps {
  item: PublicMenuItem | null;
  storeSlug: string;
  storeOpen: boolean;
  onClose: () => void;
}

export function ItemDetail({ item: current, storeSlug, storeOpen, onClose }: ItemDetailProps) {
  const dispatch = useAppDispatch();
  // The item stays on screen while the dialog animates closed.
  const item = useLastValue(current);
  const inBag = useAppSelector((state) =>
    state.cart.storeSlug === storeSlug
      ? state.cart.lines.filter((line) => line.itemId === item?.id).reduce((sum, line) => sum + line.quantity, 0)
      : 0
  );

  return (
    <ResponsiveModal
      open={Boolean(current)}
      onOpenChange={(open) => !open && onClose()}
      title={item?.name ?? ""}
      description={item?.description ?? undefined}
      hideHeader
      className="sm:max-w-md"
    >
      {item && (
        <ItemCustomizer
          // Remount per item so choices start fresh.
          key={item.id}
          item={item}
          ctaLabel={storeOpen ? "Adicionar" : "Loja fechada"}
          disabled={!storeOpen}
          alreadyChosen={inBag}
          onAdd={(line) => {
            dispatch(addLine({ storeSlug, line }));
            // No toast: the bag bar's count bumps, and a toast would cover it on a phone.
            onClose();
          }}
        />
      )}
    </ResponsiveModal>
  );
}
