"use client";

import { Download } from "lucide-react";
import type { SalesReport } from "@react-menu/contracts";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { downloadCsv } from "@/lib/csv";

/** "Exportar CSV": one file per list of the report. */
export function ExportMenu({ report }: { report: SalesReport | undefined }) {
  const suffix = report ? `${report.period.from}-a-${report.period.to}` : "";
  const exports = report
    ? [
        {
          label: "Vendas por dia",
          run: () =>
            downloadCsv(
              `vendas-por-dia-${suffix}.csv`,
              ["Data", "Pedidos", "Faturamento (R$)"],
              report.daily.map((day) => [day.date, day.orders, day.revenue])
            ),
        },
        {
          label: "Itens vendidos",
          run: () =>
            downloadCsv(
              `itens-vendidos-${suffix}.csv`,
              ["Item", "Quantidade", "Faturamento (R$)"],
              report.items.map((item) => [item.name, item.quantity, item.revenue])
            ),
        },
        {
          label: "Adicionais e escolhas",
          run: () =>
            downloadCsv(
              `adicionais-${suffix}.csv`,
              ["Adicional", "Quantidade", "Faturamento (R$)"],
              report.addons.map((addon) => [addon.name, addon.quantity, addon.revenue])
            ),
        },
        {
          label: "Consumo de estoque",
          run: () =>
            downloadCsv(
              `consumo-de-estoque-${suffix}.csv`,
              ["Ingrediente", "Consumido", "Unidade"],
              report.stock.map((row) => [row.name, row.consumed, row.unit])
            ),
        },
      ]
    : [];
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button variant="outline" disabled={!report} />}>
        <Download />
        Exportar CSV
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {exports.map((item) => (
          <DropdownMenuItem key={item.label} onClick={item.run}>
            {item.label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
