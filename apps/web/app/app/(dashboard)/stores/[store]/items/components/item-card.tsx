"use client";

import Image from "@/components/app/image";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";
import { ImageOff } from "lucide-react";
import { Row } from "@/components/app/data-table/features";
import { formatCurrencyBRL } from "@/utils/string";
import { RowActions } from "./table-row-actions";
import { AddonsColumnDialog } from "./addons-column-dialog";

interface ItemCardProps {
  row: Row<Item>;
}

/** An item as a compact card, like the add-ons': photo beside the name, price and add-ons at the foot. */
export function ItemCard({ row }: ItemCardProps) {
  const item = row.original;

  return (
    <Card className="overflow-hidden border-border bg-card py-0 shadow-sm">
      <div className="flex">
        <div className="relative w-24 shrink-0 self-stretch bg-muted">
          {item.photoUrl ? (
            <Image
              src={item.photoUrl}
              blurDataURL={item.photoBlur}
              alt={item.name}
              fill
              className="object-cover"
              sizes="96px"
            />
          ) : (
            <div className="flex h-full items-center justify-center text-muted-foreground">
              <ImageOff className="size-6 opacity-40" />
            </div>
          )}
        </div>

        <div className="flex min-w-0 flex-1 flex-col gap-2 p-3">
          <div className="flex items-start justify-between gap-2">
            <div className="flex min-w-0 flex-col gap-0.5">
              <h3 className="text-base leading-tight font-semibold text-balance text-foreground">{item.name}</h3>
              <span className="truncate text-xs text-muted-foreground">{item.category?.name ?? "Sem categoria"}</span>
            </div>
            <RowActions row={row} size="icon-xs" />
          </div>

          <p className="line-clamp-2 text-xs leading-relaxed text-muted-foreground">
            {item.description || "Sem descrição"}
          </p>

          <Separator className="my-0.5" />

          <div className="flex items-center justify-between gap-2">
            <span className="flex items-center gap-2">
              <span className="text-base font-bold text-foreground">{formatCurrencyBRL(item.price)}</span>
              {!item.isAvailable && <Badge variant="secondary">Pausado</Badge>}
            </span>
            <AddonsColumnDialog row={row} size="xs" />
          </div>
        </div>
      </div>
    </Card>
  );
}
