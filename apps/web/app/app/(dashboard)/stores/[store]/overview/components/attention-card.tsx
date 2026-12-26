import Link from "next/link";
import { CircleCheck, ImageOff, PackageX, PauseCircle } from "lucide-react";
import type { DashboardToday } from "@react-menu/contracts";
import { AskPipo } from "@/components/app/assistant/ask-pipo";
import { IngredientBadge } from "@/components/app/ingredient-badge";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { plural } from "@/lib/plural";
import { cn } from "@/lib/utils";
import { formatQuantity } from "@/utils/units";

/** "Precisa de atenção": stock at the minimum and menu items that can't sell. */
export function AttentionCard({ data, base }: { data: DashboardToday; base: string }) {
  const { menu, lowStock } = data;
  const alerts = [
    menu.soldOut > 0 && {
      key: "sold-out",
      icon: PackageX,
      text: `${plural(menu.soldOut, "item esgotado", "itens esgotados")} pelo estoque`,
      href: `${base}/inventory`,
      action: "Repor",
    },
    menu.paused > 0 && {
      key: "paused",
      icon: PauseCircle,
      text: `${plural(menu.paused, "item pausado", "itens pausados")} no cardápio`,
      href: `${base}/items`,
      action: "Ver itens",
    },
    menu.withoutPhoto > 0 && {
      key: "photo",
      icon: ImageOff,
      text: `${plural(menu.withoutPhoto, "item", "itens")} sem foto`,
      href: `${base}/items`,
      action: "Ver itens",
    },
  ].filter((alert) => !!alert);

  return (
    <Card className="h-full">
      <CardHeader>
        <CardTitle>Precisa de atenção</CardTitle>
        <CardDescription>Estoque baixo e itens que não vendem</CardDescription>
        <CardAction>
          <AskPipo
            about="o que precisa de atenção"
            questions={[
              "O que vai acabar no estoque nos próximos dias?",
              "Que ingredientes eu preciso comprar para amanhã?",
              ...(menu.paused > 0 ? ["Quais itens estão pausados no cardápio, e por quê?"] : []),
            ]}
          />
        </CardAction>
      </CardHeader>
      <CardContent className="grid content-start gap-4">
        {lowStock.length === 0 && alerts.length === 0 && (
          <p className="flex items-center gap-2 py-4 text-sm text-muted-foreground">
            <CircleCheck className="size-4 text-success" aria-hidden />
            Tudo certo por aqui.
          </p>
        )}
        {lowStock.length > 0 && (
          <div className="grid gap-2">
            <span className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
              Estoque no mínimo
            </span>
            <ul className="grid gap-1.5" aria-label="Ingredientes no estoque mínimo">
              {lowStock.slice(0, 5).map((row) => (
                <li key={row.id} className="flex items-center justify-between gap-3 text-sm">
                  <span className="flex min-w-0 items-center gap-2">
                    <IngredientBadge badge={row.badge} size="xs" />
                    <span className="truncate">{row.name}</span>
                  </span>
                  <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                    <span className={cn("font-semibold", row.stockQuantity <= 0 ? "text-destructive" : "text-foreground")}>
                      {formatQuantity(row.stockQuantity, row.unit)}
                    </span>{" "}
                    de {formatQuantity(row.minStock, row.unit)}
                  </span>
                </li>
              ))}
            </ul>
            <Link href={`${base}/inventory`} className="text-sm font-medium text-primary hover:underline">
              {lowStock.length > 5 ? `Ver os ${lowStock.length} no estoque` : "Abrir estoque"}
            </Link>
          </div>
        )}
        {alerts.length > 0 && (
          <ul className="grid gap-2" aria-label="Avisos do cardápio">
            {alerts.map(({ key, icon: Icon, text, href, action }) => (
              <li key={key} className="flex items-center gap-3 rounded-lg border p-2.5 text-sm">
                <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                <span className="min-w-0 flex-1">{text}</span>
                <Link href={href} className="shrink-0 text-sm font-medium text-primary hover:underline">
                  {action}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
