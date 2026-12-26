import { ArrowRight } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import type { preview } from "@/lib/bulk-pricing";
import { cn } from "@/lib/utils";
import { formatCurrencyBRL } from "@/utils/string";

/** "Prévia": every row with its new price and availability, before saving. */
export function BulkEditPreview({ rows }: { rows: ReturnType<typeof preview> }) {
  return (
    <section aria-label="Prévia" className="rounded-xl border">
      <p className="flex items-center justify-between border-b px-3 py-2 text-sm font-medium">
        Prévia
        <span className="text-xs font-normal text-muted-foreground">
          {rows.filter((row) => row.changed).length} de {rows.length} mudam
        </span>
      </p>
      <ul className="max-h-60 divide-y overflow-y-auto">
        {rows.map((row) => (
          <li
            key={row.id}
            className={cn("flex items-center gap-2 px-3 py-2 text-sm", !row.changed && "text-muted-foreground")}
          >
            <span className="min-w-0 flex-1 truncate">{row.name}</span>
            {row.newAvailable !== row.isAvailable && (
              <Badge variant={row.newAvailable ? "secondary" : "outline"}>
                {row.newAvailable ? "Disponível" : "Esgotado"}
              </Badge>
            )}
            <span className="tabular-nums">
              {row.newPrice !== row.price ? (
                <span className="inline-flex items-center gap-1">
                  <s className="text-muted-foreground">{formatCurrencyBRL(row.price)}</s>
                  <ArrowRight className="size-3 text-muted-foreground" aria-label="para" />
                  <span className={cn("font-semibold", row.invalid && "text-destructive")}>
                    {row.invalid ? "inválido" : formatCurrencyBRL(row.newPrice)}
                  </span>
                </span>
              ) : (
                formatCurrencyBRL(row.price)
              )}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
