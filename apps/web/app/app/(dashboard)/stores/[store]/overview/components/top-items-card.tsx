import type { DashboardToday } from "@react-menu/contracts";
import { AskPipo } from "@/components/app/assistant/ask-pipo";
import { RankedList } from "@/components/app/ranked-list";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { formatCount } from "@/lib/plural";

/** "Mais pedidos hoje", by units. */
export function TopItemsCard({ items }: { items: DashboardToday["topItems"] }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Mais pedidos hoje</CardTitle>
        <CardDescription>Unidades vendidas</CardDescription>
        <CardAction>
          <AskPipo
            about="os mais pedidos hoje"
            questions={["O que está vendendo mais hoje, comparado com a semana passada?", "Quais itens ainda não venderam hoje?"]}
          />
        </CardAction>
      </CardHeader>
      <CardContent>
        <RankedList
          rows={items.map((item) => ({
            key: item.name,
            label: item.name,
            amount: item.quantity,
            value: `${formatCount(item.quantity)} un`,
          }))}
          label="Itens mais pedidos hoje"
          empty="Nenhuma venda ainda hoje."
        />
      </CardContent>
    </Card>
  );
}
