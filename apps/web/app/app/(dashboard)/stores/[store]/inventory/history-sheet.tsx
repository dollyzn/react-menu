"use client";

import type { Ingredient, StockMovement, StockMovementType } from "@react-menu/contracts";
import { formatDateTime } from "@/lib/date-time";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { useGetStockMovementsQuery } from "@/redux/features/inventory/inventoryApi";
import { formatQuantity } from "@/utils/units";
import { cn } from "@/lib/utils";
import { useLastValue } from "@/hooks/use-last-value";

const TYPE_LABELS: Record<StockMovementType, string> = {
  purchase: "Entrada",
  waste: "Perda",
  adjustment: "Contagem",
  consumption: "Pedido",
  reversal: "Pedido cancelado",
};

/** "Pedido #12" for an order's movement; the type alone for a manual one. */
function movementTitle(movement: StockMovement) {
  const label = TYPE_LABELS[movement.type];
  return movement.orderNumber !== null ? `${label} #${movement.orderNumber}` : label;
}

export function HistorySheet({
  storeId,
  ingredient,
  onOpenChange,
}: {
  storeId: string;
  ingredient: Ingredient | null;
  onOpenChange: (open: boolean) => void;
}) {
  // The last ingredient stays on screen while the sheet slides out.
  const shown = useLastValue(ingredient);
  const { data: movements = [], isLoading } = useGetStockMovementsQuery(
    { storeId, id: shown?.id ?? 0 },
    { skip: !shown }
  );

  return (
    <Sheet open={Boolean(ingredient)} onOpenChange={onOpenChange}>
      <SheetContent className="w-full sm:max-w-md">
        <SheetHeader>
          <SheetTitle>Histórico · {shown?.name}</SheetTitle>
          <SheetDescription>Últimas 50 movimentações</SheetDescription>
        </SheetHeader>
        <div className="relative flex-1 overflow-y-auto px-4 pb-4">
          {isLoading ? (
            <Skeleton className="h-40 w-full" />
          ) : movements.length === 0 ? (
            <p className="py-10 text-center text-sm text-muted-foreground">Sem movimentações ainda.</p>
          ) : (
            <ul className="divide-y">
              {movements.map((movement) => (
                <li key={movement.id} className="flex items-start justify-between gap-3 py-3 text-sm">
                  <div>
                    <p className="font-medium">{movementTitle(movement)}</p>
                    <p className="text-xs text-muted-foreground">
                      {formatDateTime(movement.createdAt)}
                      {movement.userName && ` · ${movement.userName}`}
                      {movement.note && ` · ${movement.note}`}
                    </p>
                  </div>
                  <span
                    className={cn(
                      "font-semibold tabular-nums",
                      movement.quantity >= 0 ? "text-success" : "text-destructive"
                    )}
                  >
                    {movement.quantity >= 0 ? "+" : ""}
                    {ingredient && formatQuantity(movement.quantity, ingredient.unit)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}
