import type { Order } from "@react-menu/contracts";
import { StaffNotes } from "@/components/app/staff-notes";
import { addonLabels } from "@/lib/addon-label";
import { addonsBesidesName, lineName } from "@/lib/order-line";
import { cn } from "@/lib/utils";

/**
 * An order's lines as the counter reads them: quantity, name, add-ons and
 * notes (no prices). The order's own note (`notes`) shares the box of its
 * only item, or comes after the items.
 */
export function OrderLines({
  items,
  notes,
  className,
}: {
  items: Order["items"];
  notes?: string | null;
  className?: string;
}) {
  const order = notes ? [{ text: notes }] : [];
  const together = items.length === 1;
  return (
    <div className={cn("flex flex-col gap-1 text-sm", className)}>
      <ul className="flex flex-col gap-1">
        {items.map((line) => {
          const addons = addonsBesidesName(line);
          return (
            <li key={line.id}>
              <span className="font-semibold tabular-nums">{line.quantity}×</span> {lineName(line)}
              {addons.length > 0 && <span className="text-muted-foreground"> + {addonLabels(addons).join(", ")}</span>}
              <StaffNotes item={line.notes} order={together ? order : []} className="mt-1" />
            </li>
          );
        })}
      </ul>
      {!together && <StaffNotes order={order} className="mt-1" />}
    </div>
  );
}
