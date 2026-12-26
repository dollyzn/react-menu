import { MessageSquareWarning } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * What was written about an item and about its whole order, in one tinted box
 * so it isn't read past (kitchen, board, order detail). The order's is
 * labelled "Pedido:".
 */
export function StaffNotes({
  item,
  order,
  size = "sm",
  className,
}: {
  item?: string | null;
  order?: string | null;
  size?: "sm" | "md" | "lg";
  className?: string;
}) {
  if (!item && !order) return null;
  return (
    <div
      className={cn(
        // The note in the main text color: the gold text alone read faint.
        "flex items-start border border-warning/50 bg-warning/15 font-semibold text-foreground",
        size === "lg" ? "gap-2.5 rounded-2xl p-4 text-2xl" : "gap-2 rounded-lg px-2.5 py-1.5",
        size === "md" && "text-base",
        size === "sm" && "text-sm",
        className
      )}
    >
      <MessageSquareWarning
        aria-hidden
        className={cn("mt-0.5 shrink-0 text-warning", size === "lg" ? "size-7" : "size-4")}
      />
      <div className="flex min-w-0 flex-col gap-1 break-words">
        {item && <p>{item}</p>}
        {order && (
          <p>
            <span className="font-medium text-warning">Pedido:</span> {order}
          </p>
        )}
      </div>
    </div>
  );
}
