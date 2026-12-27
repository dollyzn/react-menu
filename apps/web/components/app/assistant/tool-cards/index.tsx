"use client";

import type {
  AssistantCancelRequests,
  AssistantDiscounts,
  AssistantPartners,
  AssistantOptionGroups,
  AssistantFoundOrders,
  AssistantOrderDetails,
  AssistantStoreStatus,
  AssistantTools,
  AssistantItemSales,
  AssistantKitchenQueue,
  AssistantMenuItems,
  AssistantOrdersNow,
  AssistantPayLater,
  AssistantSalesSummary,
  AssistantStockForecast,
  AssistantToolName,
  AssistantWhatsAppStatus,
  AssistantRecipes,
} from "@react-menu/contracts";
import { DiscountsCard, MenuItemsCard, OptionGroupsCard } from "./menu";
import { FoundOrdersCard, KitchenQueueCard, OrderDetailsCard, OrdersNowCard, PayLaterCard } from "./orders";
import { ItemSalesCard, SalesCard, TodayCard } from "./sales";
import { RecipesCard, StockCard } from "./stock";
import { CancelRequestsCard, PartnersCard, StoreStatusCard, WhatsAppCard } from "./store";

/** The card of a read tool's output (writes are shown by their approval card). */
export function ToolResult({ name, output }: { name: AssistantToolName; output: unknown }) {
  switch (name) {
    case "sales_summary":
      return <SalesCard data={output as AssistantSalesSummary} />;
    case "item_sales":
      return <ItemSalesCard data={output as AssistantItemSales} />;
    case "stock_forecast":
      return <StockCard data={output as AssistantStockForecast} />;
    case "orders_now":
      return <OrdersNowCard data={output as AssistantOrdersNow} />;
    case "kitchen_queue":
      return <KitchenQueueCard data={output as AssistantKitchenQueue} />;
    case "find_orders":
      return <FoundOrdersCard data={output as AssistantFoundOrders} />;
    case "pay_later_open":
      return <PayLaterCard data={output as AssistantPayLater} />;
    case "menu_items":
      return <MenuItemsCard data={output as AssistantMenuItems} />;
    case "store_status":
      return <StoreStatusCard data={output as AssistantStoreStatus} />;
    case "today_overview":
      return <TodayCard data={output as AssistantTools["today_overview"]["output"]} />;
    case "order_details":
      return <OrderDetailsCard data={output as AssistantOrderDetails} />;
    case "option_groups":
      return <OptionGroupsCard data={output as AssistantOptionGroups} />;
    case "recipes":
      return <RecipesCard data={output as AssistantRecipes} />;
    case "partners":
      return <PartnersCard data={output as AssistantPartners} />;
    case "cancel_requests":
      return <CancelRequestsCard data={output as AssistantCancelRequests} />;
    case "whatsapp_status":
      return <WhatsAppCard data={output as AssistantWhatsAppStatus} />;
    case "discounts":
      return <DiscountsCard data={output as AssistantDiscounts} />;
    default:
      return null;
  }
}
