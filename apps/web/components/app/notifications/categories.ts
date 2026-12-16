import { Megaphone, ShoppingBag, Store as StoreIcon, type LucideIcon } from "lucide-react";
import type { NotificationCategory } from "@react-menu/contracts";

/** Each category's name, icon and tile colors (status tokens, both themes): the bell and the preferences. */
export const NOTIFICATION_CATEGORIES: Record<NotificationCategory, { label: string; icon: LucideIcon; tile: string }> = {
  order: { label: "Pedidos", icon: ShoppingBag, tile: "bg-primary/10 text-primary" },
  store: { label: "Lojas", icon: StoreIcon, tile: "bg-success/10 text-success" },
  system: { label: "Sistema", icon: Megaphone, tile: "bg-warning/10 text-warning" },
};

export const CATEGORY_ORDER = Object.keys(NOTIFICATION_CATEGORIES) as NotificationCategory[];
