import type { OpeningInterval, StoreStatus } from './entities.ts';
import type {
  CounterPaymentMethod,
  IngredientBadge,
  IngredientUnit,
  OrderChannel,
  OrderStatus,
  PaymentMethod,
  PaymentStatus,
  StockMovementType,
} from './orders.ts';
import type { DashboardToday, SalesReport } from './reports.ts';
import type {
  WhatsAppMessageKind,
  WhatsAppMessageLog,
  WhatsAppNoticeKind,
  WhatsAppSettingsInput,
  WhatsAppTemplateStatus,
} from './whatsapp.ts';
import type { AssistantMessageFeedback } from './assistant_feedback.ts';
import type { DiscountStatus, DiscountType, ManualDiscountInput } from './discounts.ts';

/**
 * Store assistant (`/stores/:id/assistant`). The chat itself streams the AI
 * SDK's UI message protocol; these are the JSON endpoints around it and the
 * outputs of its tools, which the panel draws as cards.
 */

/** Where a store's models run, each with the store's own API key. */
export type AssistantProvider = 'anthropic' | 'openai' | 'google';

/** A model the store offers in the chat. */
export interface AssistantModelChoice {
  /** "openai:gpt-6.2-sol" (provider and the provider's model id). */
  id: string;
  provider: AssistantProvider;
  model: string;
  /** How the panel names it ("GPT-5"). */
  name: string;
  /** Input tokens the model takes, when the provider says (null: unknown). */
  contextWindow: number | null;
  /** The store's own price for the cost estimate (null: the list price). */
  pricing?: AssistantModelPricing | null;
}

/** US$ per million tokens. */
export interface AssistantModelPricing {
  input: number;
  /** Input read from the provider's cache. */
  cachedInput: number;
  output: number;
}

/**
 * `GET /stores/:id/assistant/costs` (managers): estimated US$ today and this
 * month (business days), per model, from the tokens used and each model's
 * price (the store's, or the list price; null when unknown).
 */
export interface AssistantCosts {
  today: AssistantCostPeriod;
  month: AssistantCostPeriod;
  /** Every model offered in the chat, with the price used. */
  prices: { id: string; pricing: AssistantModelPricing | null; custom: boolean }[];
}

export interface AssistantCostPeriod {
  /** Sum of the models with a price (US$). */
  total: number;
  /** Some usage had no price: the total is short. */
  partial: boolean;
  models: {
    /** "openai:gpt-6.2-sol" (also models no longer offered). */
    id: string;
    requests: number;
    tokens: AssistantTokens;
    /** US$, null without a price. */
    cost: number | null;
  }[];
}

/** The store's assistant setup (keys are never sent back: only which providers have one). */
export interface AssistantSettings {
  enabled: boolean;
  providers: AssistantProvider[];
  models: AssistantModelChoice[];
  defaultModel: string | null;
}

/**
 * `PUT /stores/:id/assistant-settings` (managers). Keys: a value saves it,
 * null removes it (and the models of that provider), left out keeps it.
 * `models` replaces the list offered in the chat; `defaultModel` must be one
 * of them.
 */
export interface AssistantSettingsInput {
  keys?: Partial<Record<AssistantProvider, string | null>>;
  models?: Omit<AssistantModelChoice, 'id'>[];
  defaultModel?: string | null;
}

/**
 * `POST /stores/:id/assistant-settings/models` (managers): the chat models
 * a key can use, asked to the provider (the key sent, or the saved one).
 */
export interface AssistantModelsInput {
  provider: AssistantProvider;
  apiKey?: string;
}

export interface AssistantModelOption {
  id: string;
  /** The provider's name for it ("Claude Opus 5.5"). */
  name: string;
  contextWindow: number | null;
}

/** "Rápido" answers with less thinking; "Detalhado" thinks more (slower, costs more). */
export type AssistantEffort = 'fast' | 'deep';

/** `GET /stores/:id/assistant` */
export interface AssistantStatus {
  /** False until a manager sets a model up: the panel offers the settings instead. */
  enabled: boolean;
  /** The models offered in the chat, and the one it starts with. */
  models: AssistantModelChoice[];
  defaultModel: string | null;
  /** Messages the store sent today (business day) and the daily limit. */
  usage: AssistantUsage;
}

export interface AssistantUsage {
  used: number;
  limit: number;
  /** Tokens the store used today, all models (input includes cached input). */
  tokens?: AssistantTokens;
}

export interface AssistantTokens {
  input: number;
  output: number;
  reasoning: number;
  cachedInput: number;
}

/** `GET /stores/:id/assistant/conversations`: your own, newest first. */
export interface AssistantConversationSummary {
  id: string;
  title: string | null;
  updatedAt: string;
}

/** `GET /stores/:id/assistant/conversations/:id`: `messages` are AI SDK UI messages. */
export interface AssistantConversationDetail extends AssistantConversationSummary {
  messages: unknown[];
  /** The person's ratings of the answers, by message id. */
  feedback: Record<string, AssistantMessageFeedback>;
}

/** Metadata of each assistant message. */
export interface AssistantMessageMetadata {
  usage?: AssistantUsage;
  /** The model that answered ("openai:gpt-6.2-sol"). */
  model?: string;
  /** Tokens of this answer (every model call of it). */
  tokens?: AssistantTokens;
  /** Input tokens of the last model call: how much of the context the conversation fills. */
  contextTokens?: number;
  /** How long each thought took, in milliseconds, in the order of the message's reasoning parts. */
  reasoningMs?: number[];
  /** Next questions written for this answer (asked once, then kept). */
  suggestions?: string[];
  /** How hard it thought (the effort chosen in the panel). */
  effort?: AssistantEffort;
  /** The panel screen the question came from ("Estoque", "Loja · Assistente"). */
  page?: string | null;
  /** Version of Pipo's instructions that answered (a hash of the system prompt). */
  promptVersion?: string;
}

/** Names of the tools, as the UI parts carry them (`tool-<name>`). */
export type AssistantToolName = keyof AssistantTools;

/** Input and output of every tool, keyed by name (the shape the AI SDK's UIMessage takes). */
export type AssistantTools = {
  sales_summary: { input: { from: string; to: string }; output: AssistantSalesSummary };
  item_sales: {
    input: { query: string; from: string; to: string; compareFrom?: string; compareTo?: string };
    output: AssistantItemSales;
  };
  stock_forecast: {
    input: { baseFrom: string; baseTo: string; days: number };
    output: AssistantStockForecast;
  };
  orders_now: { input: Record<string, never>; output: AssistantOrdersNow };
  find_orders: {
    input: { from: string; to: string; search?: string; status?: OrderStatus[] };
    output: AssistantFoundOrders;
  };
  pay_later_open: { input: { search?: string }; output: AssistantPayLater };
  menu_items: { input: { search?: string; category?: string }; output: AssistantMenuItems };
  update_items: {
    input: {
      changes: { itemId: string; price?: number; isAvailable?: boolean; name?: string; description?: string | null }[];
      summary: string;
    };
    output: { updated: number };
  };
  update_addons: {
    input: {
      changes: { addonId: string; name?: string; description?: string | null; price?: number; isAvailable?: boolean }[];
      summary: string;
    };
    output: { updated: number };
  };
  record_stock: {
    input: {
      movements: { ingredientId: number; type: 'purchase' | 'waste' | 'adjustment'; quantity: number; note?: string }[];
    };
    output: { recorded: { name: string; unit: IngredientUnit; stockQuantity: number }[] };
  };
  store_status: { input: Record<string, never>; output: AssistantStoreStatus };
  today_overview: { input: Record<string, never>; output: Omit<DashboardToday, 'pace'> };
  order_details: { input: { number: number; date?: string }; output: AssistantOrderDetails };
  option_groups: { input: { search?: string }; output: AssistantOptionGroups };
  update_option_group: {
    input: {
      groupId: string;
      name?: string;
      minChoices?: number;
      maxChoices?: number;
      replacesInName?: string | null;
      appendsToName?: boolean;
      addOptions?: { addonId: string; price?: number | null }[];
      removeOptions?: string[];
    };
    output: { name: string; minChoices: number; maxChoices: number; options: number };
  };
  create_option_group: {
    input: {
      name: string;
      minChoices: number;
      maxChoices: number;
      copyFrom?: string;
      replacesInName?: string | null;
      appendsToName?: boolean;
      options?: { addonId: string; price?: number | null }[];
      itemIds?: string[];
      replaceGroupId?: string;
    };
    output: { id: string; name: string; items: number };
  };
  update_item_extras: {
    input: {
      itemIds: string[];
      addGroupIds?: string[];
      removeGroupIds?: string[];
      addAddonIds?: string[];
      removeAddonIds?: string[];
    };
    output: { items: number };
  };
  update_item_details: {
    input: { itemId: string; name?: string; description?: string | null };
    output: { name: string; description: string | null };
  };
  set_store_status: {
    input: { status: StoreStatus };
    output: { status: StoreStatus; isOpen: boolean; closesAt: string | null; opensAt: string | null };
  };
  set_pickup_time: { input: { minutes: number }; output: { pickupEtaMinutes: number } };
  /** The weekly schedule: only the days sent change; an empty day is closed. */
  set_opening_hours: {
    input: {
      scheduleEnabled?: boolean;
      days?: { day: number; intervals: AssistantDayIntervals }[];
    };
    output: {
      scheduleEnabled: boolean;
      openingHours: OpeningInterval[];
      isOpen: boolean;
      closesAt: string | null;
      opensAt: string | null;
    };
  };
  cancel_order: {
    input: { number: number; date?: string };
    output: { number: number; status: OrderStatus; refunding: boolean };
  };
  /** What the kitchen has to make, as its screen groups it (managers). */
  kitchen_queue: { input: Record<string, never>; output: AssistantKitchenQueue };
  /** Everything left of an order made (managers). */
  mark_order_ready: {
    input: { number: number; date?: string };
    output: { number: number; status: OrderStatus };
  };
  /** Paid at the counter, all that is due; `deliver` hands it over too. */
  receive_payment: {
    input: { number: number; date?: string; method: CounterPaymentMethod; deliver?: boolean };
    output: {
      number: number;
      amount: number;
      method: CounterPaymentMethod;
      status: OrderStatus;
      /** Received, but the order stayed: why. */
      notDelivered: string | null;
    };
  };
  deliver_order: {
    input: { number: number; date?: string };
    output: { number: number; status: OrderStatus };
  };
  /** A discount and a surcharge by hand (ADR 0029), before anything is received; value 0 takes it off. */
  adjust_order_total: {
    input: { number: number; date?: string; discount?: ManualDiscountInput; surcharge?: ManualDiscountInput };
    output: { number: number; total: number; discount: number; surcharge: number };
  };
  /** An unpaid order becomes "Pagar depois"; `deliver` hands it over too. */
  mark_pay_later: {
    input: { number: number; date?: string; deliver?: boolean };
    output: { number: number; owed: number; status: OrderStatus; notDelivered: string | null };
  };
  /** A customer's open "Pagar depois" orders (all, or `orders`) received at once (managers). */
  receive_pay_later: {
    input: { customer: string; orders?: { number: number; date: string }[]; method: CounterPaymentMethod };
    output: { orders: number; amount: number; method: CounterPaymentMethod };
  };
  /** Partners (ADR 0024): sales and commission per partner in a period. */
  partners: { input: { from?: string; to?: string }; output: AssistantPartners };
  /** Cancellations a partner asked, waiting for a manager. */
  cancel_requests: { input: Record<string, never>; output: AssistantCancelRequests };
  settle_partner_commission: {
    input: { partner: string; until: string; note?: string };
    output: { partnerName: string; orders: number; total: number };
  };
  answer_cancel_request: {
    input: { number: number; date?: string; approve: boolean; note?: string };
    output: { number: number; approved: boolean };
  };
  recipes: { input: { ingredient?: string; search?: string }; output: AssistantRecipes };
  set_recipe: {
    input: {
      changes: {
        itemId?: string;
        addonId?: string;
        set?: { ingredientId: number; quantity: number }[];
        remove?: number[];
      }[];
    };
    output: { recipes: number };
  };
  create_addons: {
    input: { addons: { name: string; price: number; description?: string }[] };
    output: { addons: { id: string; name: string; price: number; existed: boolean }[] };
  };
  create_menu_items: {
    input: {
      categories: { name: string; items: { name: string; price: number; description?: string }[] }[];
    };
    output: { categories: number; items: number };
  };
  /** The store's WhatsApp (ADR 0025), managers only. */
  whatsapp_status: { input: Record<string, never>; output: AssistantWhatsAppStatus };
  update_whatsapp_settings: {
    input: WhatsAppSettingsInput;
    output: {
      notifyOrders: boolean;
      customerLogin: boolean;
      attendantEnabled: boolean;
      attendantAi: boolean;
      notices: Record<WhatsAppNoticeKind, boolean>;
    };
  };
  /** Promotions and coupons (ADR 0029), managers only. */
  discounts: { input: Record<string, never>; output: AssistantDiscounts };
  create_promotion: {
    input: {
      name: string;
      discountType: DiscountType;
      value: number;
      weekdays?: number[];
      startTime?: string;
      endTime?: string;
      startsOn?: string;
      endsOn?: string;
      itemIds?: string[];
      categories?: string[];
    };
    output: { id: string; name: string; status: DiscountStatus; running: boolean };
  };
  create_coupon: {
    input: {
      code: string;
      description?: string;
      discountType: DiscountType;
      value: number;
      maxDiscount?: number;
      minSubtotal?: number;
      startsOn?: string;
      endsOn?: string;
      usageLimit?: number;
      perCustomerLimit?: number;
      firstOrderOnly?: boolean;
    };
    output: { id: string; code: string; status: DiscountStatus };
  };
  pause_discount: {
    input: { kind: 'promotion' | 'coupon'; id: string; paused: boolean };
    output: { name: string; paused: boolean; status: DiscountStatus };
  };
};

/** `discounts`: the store's promotions and coupons, the ones on first. */
export interface AssistantDiscounts {
  promotions: {
    id: string;
    name: string;
    /** "-20%". */
    label: string;
    status: DiscountStatus;
    /** Lowering prices right now. */
    running: boolean;
    /** "Seg a Sex · 14:00–17:00 · até 31/12". */
    when: string;
    categories: string[];
    items: string[];
  }[];
  coupons: {
    id: string;
    code: string;
    description: string | null;
    status: DiscountStatus;
    /** "20% de desconto (até R$ 10,00)". */
    off: string;
    /** "pedido mínimo de R$ 30,00", "só no primeiro pedido"… */
    rules: string[];
    uses: number;
    usageLimit: number | null;
    discountTotal: number;
  }[];
}

export interface AssistantSalesSummary {
  period: { from: string; to: string; days: number };
  previousPeriod: { from: string; to: string };
  summary: {
    revenue: number;
    orders: number;
    averageTicket: number;
    units: number;
    cancelled: { orders: number; value: number };
    previous: { orders: number; revenue: number };
  };
  /** Every day of the period, up to 62 days (null for longer periods). */
  daily: { date: string; orders: number; revenue: number }[] | null;
  /** Only the hours with orders. */
  hourly: { hour: number; orders: number }[];
  topItems: { name: string; quantity: number; revenue: number }[];
  topAddons: { name: string; quantity: number; revenue: number }[];
  payments: { method: PaymentMethod; paid: boolean; orders: number; revenue: number }[];
  channels: { channel: OrderChannel; orders: number; revenue: number }[];
  /** What the sales gave away (ADR 0029), as the report's discounts card. */
  discounts: SalesReport['discounts'];
}

export interface AssistantItemSalesPeriod {
  from: string;
  to: string;
  units: number;
  revenue: number;
  daily: { date: string; units: number; revenue: number }[];
}

export interface AssistantItemSales {
  query: string;
  /** Item names (as sold) that matched the search. */
  matches: string[];
  period: AssistantItemSalesPeriod;
  comparison: AssistantItemSalesPeriod | null;
}

export type AssistantStockStatus = 'out' | 'short' | 'low' | 'ok';

/** One stock entry on the assistant's approval card. */
export interface AssistantStockEntry {
  ingredientId: number;
  name: string;
  unit: IngredientUnit;
  type: Extract<StockMovementType, 'purchase' | 'waste' | 'adjustment'>;
  quantity: number;
  before: number;
  after: number;
  note: string | null;
}

export interface AssistantStockForecast {
  /** False when the store doesn't track stock: nothing else is filled. */
  enabled: boolean;
  /** `consumed` false: nothing was used in the base (closed, no sales): the needs say nothing. */
  base: { from: string; to: string; days: number; consumed: boolean };
  /** Days ahead the forecast covers. */
  days: number;
  ingredients: {
    id: number;
    name: string;
    unit: IngredientUnit;
    badge: IngredientBadge;
    stock: number;
    minStock: number;
    /** Average a day in the base period. */
    dailyUse: number;
    /** What `days` days like the base period would take. */
    need: number;
    status: AssistantStockStatus;
  }[];
}

export interface AssistantOrdersNow {
  /** The store's usual pickup time, in minutes: older open orders are late. */
  etaMinutes: number;
  counts: Partial<Record<OrderStatus, number>>;
  orders: {
    id: string;
    number: number;
    customerName: string;
    status: OrderStatus;
    channel: OrderChannel;
    minutes: number;
    late: boolean;
    items: string;
    amountDue: number;
    /** A partner's order (ADR 0024): whose it is. */
    partnerName: string | null;
    /** Someone asked a manager to cancel it. */
    cancelRequested: boolean;
  }[];
}

/** Partners (ADR 0024) in a period: what each sold and the commission. */
export interface AssistantPartners {
  period: { from: string; to: string };
  partners: {
    id: string;
    name: string;
    paused: boolean;
    /** "10% de cada venda" / "R$ 1,50 por unidade". */
    rule: string;
    machines: string[];
    people: number;
    orders: number;
    sales: number;
    commission: number;
    /** All time: handed over, commission not paid yet. */
    toPay: { orders: number; amount: number };
  }[];
}

export interface AssistantCancelRequests {
  requests: {
    number: number;
    date: string;
    customerName: string;
    partnerName: string | null;
    reason: string;
    requestedBy: string | null;
    status: OrderStatus;
    total: number;
  }[];
}

export interface AssistantFoundOrders {
  total: number;
  orders: {
    id: string;
    number: number;
    date: string;
    customerName: string;
    status: OrderStatus;
    channel: OrderChannel;
    paymentMethod: PaymentMethod;
    total: number;
    items: string;
  }[];
}

export interface AssistantPayLater {
  count: number;
  total: number;
  /** What was searched: count and total are then of what it found. Absent on older answers. */
  search?: string | null;
  /** How many customers owe (or were found); the list has the first 12. */
  customers?: number;
  debtors: {
    name: string;
    /** Last digits only ("•• 4521"): the full number stays in the panel. */
    phone: string | null;
    orders: number;
    due: number;
    /** Their open orders, oldest first (the first 20). */
    list?: { number: number; date: string; due: number }[];
  }[];
}

export interface AssistantMenuItems {
  /** True when the store tracks stock (`stockLeft` is filled for items with a recipe). */
  inventory: boolean;
  items: {
    id: string;
    name: string;
    category: string;
    price: number;
    /** The item's own switch (false = paused by hand). */
    isAvailable: boolean;
    /** Customers can order it now (false = "Esgotado" on the menu; absent on cards saved before it). */
    onSale?: boolean;
    stockLeft: number | null;
    /** The item's choice groups ("Escolha o queijo") and free add-ons, by name. */
    groups: string[];
    addons: string[];
    /** Why it isn't on sale, when it isn't. */
    soldOut?: {
      reasons: AssistantSoldOutReason[];
      /** The ingredients below what one unit takes, the one blocking the most first. */
      missingIngredients: { name: string; unit: IngredientUnit; stock: number; perUnit: number; usedBy: string[] }[];
    };
  }[];
}

/** What update_addons changes on an add-on. */
export interface AssistantAddonFields {
  name: string;
  description: string | null;
  price: number;
  isAvailable: boolean;
}

/** One item's or add-on's recipe as Pipo reads it: per unit, in each ingredient's unit. */
export interface AssistantRecipe {
  kind: 'item' | 'addon';
  id: string;
  name: string;
  /** The item's category; null for add-ons. */
  category: string | null;
  lines: { ingredientId: number; ingredient: string; unit: IngredientUnit; quantity: number; stock: number }[];
}

export interface AssistantRecipes {
  inventory: boolean;
  /** How many matched (`recipes` lists the first 60). */
  total: number;
  recipes: AssistantRecipe[];
  /** The store's ingredients matching the `ingredient` asked, with ids. */
  ingredients: { id: number; name: string; unit: IngredientUnit; stock: number }[];
}

/** Why an item is "Esgotado" on the menu (`#menu/availability`). */
export type AssistantSoldOutReason =
  | { kind: 'paused' }
  | { kind: 'stock' }
  | {
      kind: 'group';
      groupId: string;
      group: string;
      minChoices: number;
      onSale: number;
      blocked: { name: string; why: 'paused' | 'stock' }[];
    };

/**
 * `POST /stores/:id/assistant/conversations/:id/suggestions`: three next
 * questions for the conversation's last answer (empty while a change waits
 * for approval). Not counted in the daily limit; its tokens count in the cost.
 */
export interface AssistantSuggestions {
  messageId: string | null;
  suggestions: string[];
}

/** A choice group as the assistant reads it. */
export interface AssistantOptionGroup {
  id: string;
  name: string;
  /** 0 = optional. */
  minChoices: number;
  maxChoices: number;
  allowRepeat: boolean;
  /** Price by pick order, or null (each option's price). */
  pickPrices: number[] | null;
  /** The word of the item's name the pick replaces on the staff screens, or null. */
  replacesInName: string | null;
  /** The pick goes at the end of the item's name on the staff screens. */
  appendsToName: boolean;
  options: { addonId: string; name: string; price: number }[];
  /** Items that offer it (names: the first 12). */
  items: { count: number; names: string[] };
}

export interface AssistantOptionGroups {
  groups: AssistantOptionGroup[];
  /** Every add-on of the store (the options a group or an item can take). */
  addons: { id: string; name: string; price: number }[];
}

export interface AssistantStoreStatus {
  status: StoreStatus;
  /** Taking online orders right now (status, schedule and "closed until"). */
  isOpen: boolean;
  closesAt: string | null;
  opensAt: string | null;
  scheduleEnabled: boolean;
  /** The week's intervals (day 0 = Sunday), by day then opening. */
  openingHours: OpeningInterval[];
  pickupEtaMinutes: number;
}

/** One day's intervals ("HH:mm"; closing before opening crosses midnight). */
export type AssistantDayIntervals = { opens: string; closes: string }[];

/** `kitchen_queue`: batches in the order to make them (the first 30). */
export interface AssistantKitchenQueue {
  /** Units left to make, every batch counted. */
  units: number;
  /** How many batches there are. */
  total: number;
  batches: {
    key: string;
    name: string;
    quantity: number;
    addons: string[];
    notes: string | null;
    orderNotes: string | null;
    orders: {
      id: string;
      number: number;
      /** Only when it is left from another day (numbers start again each day). */
      date: string | null;
      quantity: number;
      partnerName: string | null;
      cancelRequested: boolean;
    }[];
  }[];
}

export interface AssistantOrderDetails {
  id: string;
  number: number;
  date: string;
  customerName: string;
  /** Last digits only. */
  customerPhone: string | null;
  status: OrderStatus;
  channel: OrderChannel;
  paymentMethod: PaymentMethod;
  paymentStatus: PaymentStatus;
  payLater: boolean;
  /** What makes the total up (absent on older answers); `discount` is the one by hand. */
  subtotal?: number;
  couponDiscount?: number;
  discount?: number;
  surcharge?: number;
  total: number;
  amountPaid: number;
  amountDue: number;
  notes: string | null;
  createdAt: string;
  /** A partner's order (ADR 0024): whose it is, and a cancellation waiting, if any. */
  partnerName: string | null;
  cancelRequest: { reason: string } | null;
  lines: { name: string; quantity: number; total: number; addons: string[]; notes: string | null }[];
  history: { status: OrderStatus; at: string }[];
}

/** A choice group's rule and options, for the approval cards. */
export interface AssistantGroupRule {
  name: string;
  minChoices: number;
  maxChoices: number;
  /** How the pick renames the item on the staff screens (absent on cards saved before it). */
  replacesInName?: string | null;
  appendsToName?: boolean;
  options: { name: string; price: number }[];
}

/**
 * Shown with a write that waits for approval (`data-approval` part, keyed by
 * the tool call): what will change, from the database.
 */
export type AssistantApprovalPreview =
  | {
      kind: 'update_items';
      toolCallId: string;
      summary: string;
      rows: {
        itemId: string;
        name: string;
        /** Name and description are absent on cards saved before they could change. */
        before: { price: number; isAvailable: boolean; name?: string; description?: string | null };
        after: { price: number; isAvailable: boolean; name?: string; description?: string | null };
      }[];
    }
  | {
      kind: 'update_addons';
      toolCallId: string;
      summary: string;
      rows: {
        addonId: string;
        name: string;
        before: AssistantAddonFields;
        after: AssistantAddonFields;
      }[];
    }
  | { kind: 'record_stock'; toolCallId: string; rows: AssistantStockEntry[] }
  /** One entry per card: conversations saved before entries came in a list. */
  | ({ kind: 'record_stock'; toolCallId: string; rows?: undefined } & Omit<AssistantStockEntry, 'ingredientId'>)
  | {
      kind: 'store_status';
      toolCallId: string;
      before: { status: StoreStatus; isOpen: boolean };
      status: StoreStatus;
      scheduleEnabled: boolean;
    }
  | { kind: 'pickup_time'; toolCallId: string; before: number; after: number }
  | {
      kind: 'opening_hours';
      toolCallId: string;
      /** The days that change, Monday first. */
      days: { day: number; before: AssistantDayIntervals; after: AssistantDayIntervals }[];
      /** Following the schedule turns on or off (null: stays). */
      schedule: { before: boolean; after: boolean } | null;
      /** After the change: off, the hours are kept but open and close nothing. */
      scheduleEnabled: boolean;
      /** In maintenance the store stays closed whatever the hours say. */
      maintenance: boolean;
    }
  | {
      kind: 'settle_partner';
      toolCallId: string;
      partnerName: string;
      until: string;
      orders: number;
      total: number;
      note: string | null;
    }
  | {
      kind: 'cancel_request';
      toolCallId: string;
      number: number;
      customerName: string;
      partnerName: string | null;
      reason: string;
      approve: boolean;
      amountPaid: number;
      note: string | null;
    }
  | {
      kind: 'cancel_order';
      toolCallId: string;
      number: number;
      customerName: string;
      status: OrderStatus;
      total: number;
      amountPaid: number;
      items: string;
    }
  | {
      kind: 'order_ready';
      toolCallId: string;
      number: number;
      customerName: string;
      partnerName: string | null;
      /** Someone asked a manager to cancel it. */
      cancelRequested: boolean;
      /** What is left to make. */
      items: string;
    }
  | {
      kind: 'receive_payment';
      toolCallId: string;
      number: number;
      customerName: string;
      method: CounterPaymentMethod;
      /** What is due now; `alreadyPaid` came before (items added after paying). */
      amount: number;
      alreadyPaid: number;
      /** Held for its payment: receiving sends it to the kitchen. */
      toKitchen: boolean;
      deliver: boolean;
      items: string;
      /** Handed over with it: what the kitchen never sees (drinks). */
      extras: string | null;
    }
  | {
      kind: 'deliver_order';
      toolCallId: string;
      number: number;
      customerName: string;
      partnerName: string | null;
      items: string;
      extras: string | null;
      /** "Pagar depois": what stays open. */
      owed: number;
    }
  | {
      kind: 'adjust_order';
      toolCallId: string;
      number: number;
      customerName: string;
      /** In R$, whatever way they were given. */
      before: { discount: number; surcharge: number; total: number };
      after: { discount: number; surcharge: number; total: number };
      discountReason: string | null;
      surchargeReason: string | null;
    }
  | {
      kind: 'pay_later';
      toolCallId: string;
      number: number;
      customerName: string;
      /** Last digits only. */
      customerPhone: string | null;
      owed: number;
      deliver: boolean;
      items: string;
      extras: string | null;
    }
  | {
      kind: 'receive_pay_later';
      toolCallId: string;
      customerName: string;
      customerPhone: string | null;
      method: CounterPaymentMethod;
      amount: number;
      orders: { number: number; date: string; due: number }[];
    }
  | {
      kind: 'option_group';
      toolCallId: string;
      /** Everything that offers the group changes with it. */
      items: { count: number; names: string[] };
      before: AssistantGroupRule;
      after: AssistantGroupRule;
    }
  | {
      kind: 'new_option_group';
      toolCallId: string;
      group: AssistantGroupRule;
      /** The group copied, when it is a copy. */
      copyOf: string | null;
      /** The items that start offering it, and the group it takes the place of there. */
      items: string[];
      replaces: string | null;
    }
  | {
      kind: 'item_extras';
      toolCallId: string;
      rows: {
        name: string;
        groups: { before: string[]; after: string[] };
        addons: { before: string[]; after: string[] };
      }[];
    }
  | {
      kind: 'item_details';
      toolCallId: string;
      before: { name: string; description: string | null };
      after: { name: string; description: string | null };
    }
  | {
      kind: 'recipes';
      toolCallId: string;
      /** Each recipe changed: every ingredient, before → after per unit (null = not in it). */
      rows: {
        kind: 'item' | 'addon';
        /** Absent on cards saved before it. */
        id?: string;
        name: string;
        lines: { ingredient: string; unit: IngredientUnit; before: number | null; after: number | null }[];
      }[];
    }
  | {
      kind: 'create_addons';
      toolCallId: string;
      /** `existed`: the store already has an add-on of that name, which is used instead. */
      addons: { name: string; price: number; description: string | null; existed: boolean }[];
    }
  | {
      kind: 'create_menu_items';
      toolCallId: string;
      categories: { name: string; isNew: boolean; items: { name: string; price: number; description: string | null }[] }[];
    }
  | {
      kind: 'new_promotion';
      toolCallId: string;
      name: string;
      label: string;
      when: string;
      categories: string[];
      /** Up to 30 of the items it lowers, with the price before and during it. */
      items: { name: string; price: number; promotedPrice: number }[];
      moreItems: number;
    }
  | {
      kind: 'new_coupon';
      toolCallId: string;
      code: string;
      description: string | null;
      off: string;
      rules: string[];
    }
  | {
      kind: 'pause_discount';
      toolCallId: string;
      target: 'promotion' | 'coupon';
      name: string;
      detail: string;
      paused: boolean;
    }
  | {
      kind: 'whatsapp_settings';
      toolCallId: string;
      /** Only what changes; `note` says when a notice turned on still won't go out. */
      rows: {
        key: 'notifyOrders' | 'customerLogin' | 'attendantEnabled' | 'attendantAi' | WhatsAppNoticeKind;
        label: string;
        before: boolean;
        after: boolean;
        note: string | null;
      }[];
    };

/** `whatsapp_status`: the store's WhatsApp as the tab shows it (never a customer's phone). */
export interface AssistantWhatsAppStatus {
  number: string;
  name: string | null;
  /** A WhatsApp Business app number also used on the phone. */
  coexistence: boolean;
  /** The token stopped working: connect again. */
  broken: boolean;
  lastError: string | null;
  /** Meta refused a message for the payment method. */
  paymentIssue: boolean;
  notifyOrders: boolean;
  customerLogin: boolean;
  /** The attendant that answers customers (ADR 0030): on, with the AI, and the conversations a person has now. */
  attendant: { enabled: boolean; ai: boolean; waitingForPerson: number };
  /** Free text, only to customers who asked ("Quero acompanhar meu pedido"). */
  notices: {
    kind: WhatsAppNoticeKind;
    label: string;
    when: string;
    enabled: boolean;
  }[];
  loginTemplate: { status: WhatsAppTemplateStatus; reason: string | null };
  /** Today's messages per status. */
  today: Record<WhatsAppMessageLog['status'], number>;
  /** The last failed ones among the recent messages. */
  failures: {
    kind: WhatsAppMessageKind;
    errorTitle: string | null;
    orderNumber: number | null;
    customerName: string | null;
    at: string;
  }[];
}
