"use client";

import { useState } from "react";
import { useParams } from "next/navigation";
import { BadgePercent, Plus, TicketPercent } from "lucide-react";
import type { Coupon, Promotion } from "@react-menu/contracts";
import { DataTable } from "@/components/data-table";
import { AskPipo } from "@/components/app/assistant/ask-pipo";
import { PAGE_TAB_PANEL, PageTabsList, type PageTab } from "@/components/app/layout/page-tabs";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent } from "@/components/ui/tabs";
import { useQueryParam } from "@/hooks/use-query-param";
import { useTableQuery } from "@/hooks/use-table-query";
import type { StoreScopedListArg } from "@/redux/api/listQueryParams";
import { useGetCouponsQuery, useGetPromotionsQuery } from "@/redux/features/discount/discountApi";
import type { PaginatedList } from "@/types/paginated-list";
import { ManagementPageShell } from "../components/management-page-shell";
import { CouponDialog } from "./components/coupon-dialog";
import { couponColumns, couponColumnsConfig, renderCouponCard } from "./components/coupon-columns";
import { PromotionDialog } from "./components/promotion-dialog";
import { promotionColumns, promotionColumnsConfig, renderPromotionCard } from "./components/promotion-columns";

const TABS: PageTab[] = [
  { value: "promocoes", label: "Promoções", icon: BadgePercent },
  { value: "cupons", label: "Cupons", icon: TicketPercent },
];

/** The table's own URL keys (`use-url-table-state`): a tab starts on its own first page. */
const TABLE_KEY = (key: string) => key === "page" || key === "size" || key === "sort" || key.startsWith("f.");

type ListArgs = Parameters<Parameters<typeof useTableQuery>[1]>[0];
const listArg = (storeId: string) => ({ filterParam, sortingParam, paginationParam }: ListArgs) => ({
  storeId,
  filters: filterParam as Record<string, string | string[] | null | undefined>,
  sort: sortingParam,
  pagination: paginationParam,
});

function PromotionsTable({ storeId }: { storeId: string }) {
  const table = useTableQuery<Promotion, PaginatedList<Promotion>, StoreScopedListArg>(
    useGetPromotionsQuery,
    listArg(storeId)
  );
  return (
    <DataTable<Promotion>
      tableId={`promotions-${storeId}`}
      loading={table.loading && table.data.length === 0}
      fetching={table.loading}
      facets={table.facets}
      facetsStale={table.facetsStale}
      data={table.data}
      rowCount={table.rowCount}
      getRowId={(row) => row.id}
      columns={promotionColumns}
      columnsConfig={promotionColumnsConfig}
      className="bg-card"
      externalPagination={table.pagination}
      onExternalPaginationChange={table.setPagination}
      externalSorting={table.sorting}
      onExternalSortingChange={table.setSorting}
      externalColumnFilters={table.filters}
      onExternalColumnFiltersChange={table.setFilters}
      renderCard={renderPromotionCard}
      defaultCardsOnMobile
    />
  );
}

function CouponsTable({ storeId }: { storeId: string }) {
  const table = useTableQuery<Coupon, PaginatedList<Coupon>, StoreScopedListArg>(useGetCouponsQuery, listArg(storeId));
  return (
    <DataTable<Coupon>
      tableId={`coupons-${storeId}`}
      loading={table.loading && table.data.length === 0}
      fetching={table.loading}
      facets={table.facets}
      facetsStale={table.facetsStale}
      data={table.data}
      rowCount={table.rowCount}
      getRowId={(row) => row.id}
      columns={couponColumns}
      columnsConfig={couponColumnsConfig}
      className="bg-card"
      externalPagination={table.pagination}
      onExternalPaginationChange={table.setPagination}
      externalSorting={table.sorting}
      onExternalSortingChange={table.setSorting}
      externalColumnFilters={table.filters}
      onExternalColumnFiltersChange={table.setFilters}
      renderCard={renderCouponCard}
      defaultCardsOnMobile
    />
  );
}

/** "Perguntar ao Pipo" per tab: he reads them (`discounts`) and creates them with approval. */
const ASK = {
  promocoes: [
    "Quais promoções estão valendo agora?",
    "Que promoção ajudaria nos horários mais fracos da semana?",
    "Cria 15% nos pastéis doces de segunda a sexta, das 14h às 17h",
    "Quanto as promoções deram de desconto este mês?",
  ],
  cupons: [
    "Quais cupons foram mais usados e quanto descontaram?",
    "Cria um cupom de boas-vindas de 10% só no primeiro pedido",
    "Algum cupom está perto do limite de usos?",
  ],
};

/**
 * Promoções e cupons (managers; ADR 0029): promotions lower menu prices by
 * themselves in their days and hours; coupons are codes typed at the bag or
 * the POS. Each tab's table keeps its view in the URL; switching tabs starts
 * the other on its first page.
 */
export default function PromotionsPage() {
  const { store: storeId } = useParams<{ store: string }>();
  const [tabParam, setTabParam] = useQueryParam("aba");
  const tab = tabParam === "cupons" ? "cupons" : "promocoes";
  const [creating, setCreating] = useState(false);

  const action = (
    <div className="flex items-center gap-2">
      <AskPipo about={tab === "cupons" ? "os cupons" : "as promoções"} questions={ASK[tab]} managers />
      <Button onClick={() => setCreating(true)}>
        <Plus /> {tab === "cupons" ? "Novo cupom" : "Nova promoção"}
      </Button>
    </div>
  );

  return (
    <ManagementPageShell
      storeId={storeId}
      pageLabel="Promoções e cupons"
      description="Preços promocionais por dia e horário, e códigos de desconto para os clientes."
      action={action}
    >
      <Tabs
        value={tab}
        onValueChange={(value) =>
          setTabParam(value === "promocoes" ? null : String(value), (params) => {
            for (const key of [...params.keys()]) if (TABLE_KEY(key)) params.delete(key);
          })
        }
        className="gap-4"
      >
        <PageTabsList tabs={TABS} />
        <TabsContent value="promocoes" className={PAGE_TAB_PANEL}>
          <PromotionsTable storeId={storeId} />
        </TabsContent>
        <TabsContent value="cupons" className={PAGE_TAB_PANEL}>
          <CouponsTable storeId={storeId} />
        </TabsContent>
      </Tabs>
      <PromotionDialog
        storeId={storeId}
        promotion={null}
        open={creating && tab === "promocoes"}
        onOpenChange={setCreating}
      />
      <CouponDialog storeId={storeId} coupon={null} open={creating && tab === "cupons"} onOpenChange={setCreating} />
    </ManagementPageShell>
  );
}
