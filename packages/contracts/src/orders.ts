import type { ManualDiscountInput } from './discounts.ts';
import type { OrderCancelRequest } from './partners.ts';
import type { OpeningInterval } from './entities.ts';
export type OrderStatus =
  | 'pending_payment'
  | 'received'
  | 'preparing'
  | 'ready'
  | 'completed'
  | 'cancelled';
/** `partner`: sold by a partner on their card machine (ADR 0024). */
export type OrderChannel = 'online' | 'pos' | 'partner';
/** `mercado_pago` is legacy (Checkout Pro redirect); new orders use pix/card/counter. */
export type PaymentMethod = 'pix' | 'card' | 'point' | 'counter' | 'mercado_pago';
/**
 * How a counter payment was received, as the cashier recorded it. Credit and
 * debit here were charged on a machine outside the system (the integrated one
 * is `point`).
 */
export type CounterPaymentMethod = 'cash' | 'pix' | 'credit' | 'debit';
/** Methods a customer can pick at checkout. */
export type CheckoutPaymentMethod = 'pix' | 'card' | 'counter';
/** Online methods paid on the order page. */
export type OnlinePaymentMethod = 'pix' | 'card';
export type PaymentAttemptStatus = 'pending' | 'approved' | 'rejected' | 'expired' | 'refunded';
export type PaymentStatus = 'pending' | 'paid' | 'failed' | 'refunded';
export type IngredientUnit = 'g' | 'kg' | 'ml' | 'l' | 'un';
export type StockMovementType = 'purchase' | 'adjustment' | 'waste' | 'consumption' | 'reversal';

export type OrderItemAddon = {
  id: number;
  orderItemId: number;
  addonId: string | null;
  name: string;
  /** The choice group it was picked in ("Recheio extra"); null for a plain add-on. */
  groupName: string | null;
  /** The line's `displayName` already says it: the staff screens don't list it again. */
  inName: boolean;
  unitPrice: number;
};

export type OrderItem = {
  id: number;
  orderId: string;
  itemId: string | null;
  name: string;
  /**
   * The name on the staff screens (kitchen, board) when a choice renames the
   * item ("Pastel de Frango com Catupiry"); null = `name`.
   */
  displayName: string | null;
  unitPrice: number;
  quantity: number;
  /** Units the kitchen has finished (0..quantity). */
  preparedQuantity: number;
  requiresPreparation: boolean;
  notes: string | null;
  /** What the line sold for: (unit price + add-ons) × quantity − `promotionDiscount` − `discount`. */
  total: number;
  /** Taken off this line by hand at the POS (0: none), and why. */
  discount: number;
  discountReason: string | null;
  /** The item's price before a promotion (null: none applied; `unitPrice` is the one sold). */
  listUnitPrice: number | null;
  /** The promotion's name when it was sold. */
  promotionName: string | null;
  /** "Leve N, pague M": the free units taken off the line (0: none). */
  promotionDiscount: number;
  /** Added while the order waited in the queue (null: placed with it). */
  addedAt: string | null;
  addedById: string | null;
  addons: OrderItemAddon[];
};

/** Staff view of an order. */
export type Order = {
  id: string;
  storeId: string;
  /** Daily number per store, shown as #12. */
  number: number;
  businessDate: string;
  customerId: string | null;
  customerName: string;
  customerPhone: string | null;
  channel: OrderChannel;
  status: OrderStatus;
  paymentMethod: PaymentMethod;
  paymentStatus: PaymentStatus;
  /** Counter orders: how it was paid (null until paid, and on orders paid before this was kept). */
  counterMethod: CounterPaymentMethod | null;
  /** When the payment was recorded (null on orders paid before this was kept). */
  paidAt: string | null;
  /** Who received a counter payment. */
  paidById: string | null;
  /**
   * "Pagar depois" (fiado): when it was sent that way. Handed over unpaid and
   * settled another day; open while `paymentStatus` isn't `paid`.
   */
  payLaterAt: string | null;
  /** The items (promotions applied). */
  subtotal: number;
  /** The coupon used (ADR 0029); the code stays after the coupon is deleted. */
  couponId: string | null;
  couponCode: string | null;
  couponDiscount: number;
  /** Given by hand (POS or board), after the coupon. */
  manualDiscount: number;
  manualDiscountReason: string | null;
  /** `couponDiscount` + `manualDiscount`. */
  discount: number;
  /** Added by hand (packaging, a service fee), after the discounts, and why. */
  surcharge: number;
  surchargeReason: string | null;
  /** `subtotal` − `discount` + `surcharge`. */
  total: number;
  /** Received so far (all receipts); paid when it covers the total. */
  amountPaid: number;
  /** Still to receive: what was added after it was paid, or all of it. */
  amountDue: number;
  notes: string | null;
  publicToken: string;
  createdById: string | null;
  readyAt: string | null;
  /** Its last status change or kitchen progress ("Parado há N min" on the board). */
  movedAt: string | null;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
  /** Channel `partner` (ADR 0024): who sold it. */
  partnerId: string | null;
  /** The partner's commission, fixed when it was placed. */
  commissionAmount: number | null;
  /** The partner handed it to their customer (after the store handed it to them). */
  partnerDeliveredAt: string | null;
  /** Commission paid in this settlement (null: still to pay). */
  partnerSettlementId: string | null;
  /** On the staff's lists and details: the partner's name. */
  partner?: { id: string; name: string } | null;
  /** On the staff's lists and details: a cancellation waiting for a manager. */
  cancelRequest?: OrderCancelRequest | null;
  items: OrderItem[];
  /** Only on GET /orders/:id: status changes and who made them. */
  history?: OrderHistoryEntry[];
  /** Only on GET /orders/:id: online payment attempts, oldest first. */
  payments?: StaffPayment[];
  /** Only on GET /orders/:id: cancelled after an online payment that wasn't refunded yet. */
  refundPending?: boolean;
  /** Only on GET /orders/:id: who received the counter payment. */
  paidBy?: { id: string; name: string | null } | null;
  /** Only on GET /orders/:id: who gave the discount by hand. */
  manualDiscountBy?: { id: string; name: string | null } | null;
  /** Only on GET /orders/:id: who added the surcharge. */
  surchargeBy?: { id: string; name: string | null } | null;
  /** Only on GET /orders/:id: every amount received, oldest first. */
  receipts?: OrderReceipt[];
};

/** Money received for an order (it may be paid in more than one go). */
export type OrderReceipt = {
  amount: number;
  /** Card fee the customer paid on top (online checkout); not part of `amount`. */
  fee: number;
  paymentMethod: PaymentMethod;
  counterMethod: CounterPaymentMethod | null;
  receivedAt: string;
  /** Who took it at the counter (null: online or the card machine). */
  receivedBy: { id: string; name: string | null } | null;
};

/** A payment attempt as staff see it (no gateway ids). */
export type StaffPayment = {
  method: OnlinePaymentMethod;
  status: PaymentAttemptStatus;
  statusDetail: string | null;
  amount: number;
  /** Card fee the customer paid on top of `amount`. */
  fee: number;
  createdAt: string;
};

export type OrderHistoryEntry = {
  fromStatus: OrderStatus | null;
  toStatus: OrderStatus;
  createdAt: string;
  /** null: the customer (online order) or the system (payment webhook). */
  user: { id: string; name: string | null } | null;
};

/** Customer view at GET /public/orders/:token (no internal ids or phone). */
export type PublicOrder = Pick<
  Order,
  | 'number'
  | 'customerName'
  | 'status'
  | 'paymentMethod'
  | 'paymentStatus'
  | 'subtotal'
  | 'couponCode'
  | 'couponDiscount'
  | 'manualDiscount'
  | 'surcharge'
  | 'surchargeReason'
  | 'total'
  | 'amountDue'
  | 'notes'
  | 'createdAt'
  | 'readyAt'
  | 'completedAt'
> & {
  publicToken: string;
  /** How long it still takes; null once out of the kitchen (ready, handed over, cancelled). */
  wait: WaitEstimate | null;
  /**
   * "Acompanhar pelo WhatsApp" (ADR 0025): the store's chat with "Quero
   * acompanhar meu pedido" written (its message finds the order by the
   * number), and whether it is followed now (notices for 23 hours). Null
   * when the store doesn't send notices or the order is over.
   */
  whatsapp: { link: string; following: boolean } | null;
  store: {
    name: string;
    slug: string;
    pickupEtaMinutes: number;
    address: string | null;
    phone: string | null;
    /** The store's logo (the tracking page uses it as its icon). */
    photoUrl: string | null;
  };
  /** Status changes, oldest first. */
  timeline: { status: OrderStatus; at: string }[];
  items: (Pick<
    OrderItem,
    | 'itemId'
    | 'name'
    | 'unitPrice'
    | 'listUnitPrice'
    | 'promotionName'
    | 'quantity'
    | 'notes'
    | 'total'
    | 'discount'
    | 'promotionDiscount'
  > & {
    addons: Pick<OrderItemAddon, 'addonId' | 'name' | 'groupName' | 'unitPrice'>[];
  })[];
  /** Latest payment attempt (Pix or card), if any. */
  payment: PublicPayment | null;
  /** How the order can be paid; only while it waits for payment. */
  checkout: {
    methods: OnlinePaymentMethod[];
    mercadoPagoPublicKey: string | null;
    /** Card installments the store offers (1 = à vista). */
    maxInstallments: number;
    /** Card fee the customer pays on top, in percent per type; null: none. */
    cardFees: CardFees | null;
  } | null;
};

/**
 * "Pronto em ~12 min": the kitchen's queue and learned pace plus the store's
 * frying minutes (`live`), or the store's fixed estimate until there is a pace.
 * 0: nothing to make (drinks).
 */
export type WaitEstimate = { minutes: number; live: boolean };

/** Percent of the order the customer pays on top for each card type. */
export type CardFees = { credit: number; debit: number };

/** A payment attempt as the customer sees it (no gateway ids). */
export type PublicPayment = {
  method: OnlinePaymentMethod;
  status: PaymentAttemptStatus;
  /** Gateway detail, e.g. `cc_rejected_insufficient_amount`. */
  statusDetail: string | null;
  /** What went to the order. */
  amount: number;
  /** Card fee paid on top of `amount` (0: none). */
  fee: number;
  /** Pix to pay, while it is pending. */
  pix: { qrCode: string; ticketUrl: string | null; expiresAt: string | null } | null;
  /** 3-D Secure: the bank's page where the payer confirms the card (pending only). */
  challenge: { url: string; expiresAt: string | null } | null;
  /** Development fake gateway: the page may simulate the payment. */
  simulated: boolean;
};

/** POST /public/orders/:token/payments. Card data is tokenized in the browser. */
export type PublicPaymentRequest = {
  method: OnlinePaymentMethod;
  payer: { email: string };
  card?: {
    token: string;
    installments: number;
    paymentMethodId: string;
    /** credit_card or debit_card, from the card form. */
    paymentTypeId?: string;
    issuerId?: string;
    identification?: { type: string; number: string };
  };
  /** The total shown to the customer (order plus card fee); 409 `E_AMOUNT_CHANGED` when it changed. */
  amount?: number;
};

/**
 * Response of placing a public order. The device follows it by its public
 * token; the whole history needs a verified phone (ADR 0025).
 */
export type PlacedPublicOrder = PublicOrder;

/** One order in a customer's history list. */
export type PublicOrderSummary = Pick<
  PublicOrder,
  'publicToken' | 'number' | 'status' | 'paymentStatus' | 'total' | 'createdAt' | 'readyAt'
> & {
  store: { name: string; slug: string };
  /**
   * `itemId`: the menu item (null if deleted since; "Peça novamente" shows its
   * photo from today's menu). `details`: its add-ons and picks ("Recheio extra: Carne").
   */
  items: { itemId: string | null; name: string; quantity: number; details: string[] }[];
};

/**
 * GET /public/menu/:slug/my-orders with `Customer-Token` (a verified phone's
 * session, ADR 0025): the store's orders of that phone, counter ones too.
 */
export type CustomerOrders = {
  /** The name the store knows the phone by (null: no order yet); the phone masked. */
  customer: { name: string | null; phone: string };
  orders: PublicOrderSummary[];
};

/** POST /public/menu/:slug/customer-login */
export type CustomerLoginStartInput =
  | { method: 'message' }
  | { method: 'code'; phone: string };

/** The answer of starting a sign-in; `secret` claims the session (keep it in memory only). */
export type CustomerLoginChallenge =
  | {
      id: string;
      secret: string;
      method: 'message';
      /** What the customer sends; the link already writes it. */
      code: string;
      /** wa.me link to the store's number with the message written. */
      link: string;
      displayPhoneNumber: string;
      expiresAt: string;
    }
  | {
      id: string;
      secret: string;
      method: 'code';
      /** Where the code went, masked. */
      phone: string;
      expiresAt: string;
    };

/**
 * POST /public/menu/:slug/customer-login/:id `{ secret, code? }`: pending
 * until the message arrives (or without the code); then the session, once.
 * 410 `E_LOGIN_EXPIRED`, 422 `E_LOGIN_CODE_INVALID` (`details.attemptsLeft`),
 * 429 `E_LOGIN_LOCKED`.
 */
export type CustomerLoginClaim =
  | { status: 'pending' }
  | {
      status: 'verified';
      /** Sent as `Customer-Token` to my-orders. */
      customerToken: string;
      customer: CustomerOrders['customer'];
    };

/** One line of a new order. Prices are always computed by the API. */
export type OrderLineInput = {
  itemId: string;
  quantity: number;
  /** Add-ons outside choice groups. */
  addonIds?: string[];
  /** What was picked in each choice group (the group sets the price). */
  choices?: { groupId: string; addonId: string }[];
  notes?: string;
  /** POS only: a discount by hand on this line (counts in the attendants' limit). */
  discount?: ManualDiscountInput;
};

export type CreatePublicOrderInput = {
  customer: { name: string; phone: string };
  paymentMethod: PaymentMethod;
  lines: OrderLineInput[];
  notes?: string;
  /** A coupon (ADR 0029): a 422 says why it doesn't apply. */
  couponCode?: string;
};

export type CreatePosOrderInput = {
  customer: { name: string; phone?: string };
  lines: OrderLineInput[];
  notes?: string;
  /** Paid as it was sent; left out: paid later or on the card machine. */
  counterMethod?: CounterPaymentMethod;
  /** About to be charged on the card machine (the store may hold it from the kitchen). */
  payOnMachine?: boolean;
  /** "Pagar depois" (fiado): handed over unpaid, settled another day; needs the phone. */
  payLater?: boolean;
  /** A coupon the customer showed (ADR 0029). */
  couponCode?: string;
  /** A discount by hand: attendants up to the store's limit, with the lines' (403 `E_DISCOUNT_LIMIT`). */
  discount?: ManualDiscountInput;
  /** A surcharge (packaging, a service fee): R$ or a percent of the subtotal. */
  surcharge?: ManualDiscountInput;
  /** With `counterMethod`: the total the cashier showed and took (409 `E_AMOUNT_CHANGED` when it differs). */
  amount?: number;
};

/** GET /orders/pay-later (managers, paginated): open "pagar depois" orders, any day, oldest first by default. */
export type PayLaterOrder = Order & {
  /** Who sent it as "pagar depois". */
  payLaterBy: { id: string; name: string | null } | null;
};

/** GET /orders/pay-later/summary (managers): the tab's count and who owes the most. */
export type PayLaterSummary = {
  count: number;
  total: number;
  /** How many customers owe, and since when the oldest open order. */
  customers: number;
  since: string | null;
  /** Up to 12, the most owed first (one per phone, or per name without one). */
  debtors: { name: string; phone: string | null; orders: number; due: number }[];
};

/**
 * GET /orders/pay-later/customers (managers, paginated): open "pagar depois"
 * grouped by customer (one per phone, or per name without one), with their
 * orders oldest first.
 */
export type PayLaterCustomer = {
  /** The phone, or "name:<name>" without one. */
  key: string;
  name: string;
  phone: string | null;
  due: number;
  /** When the oldest open order was placed. */
  since: string;
  orders: PayLaterOrder[];
};

/** GET /orders/pay-later/customers sorts (allowlisted). */
export type PayLaterCustomerSort = "due:desc" | "since:asc" | "name:asc";

/**
 * POST /orders/pay-later/receive (managers): several open orders of one
 * customer received at once, each for what it owes, the same way. `amount`
 * is the total on screen (409 `E_AMOUNT_CHANGED` if it changed).
 */
export type ReceivePayLaterInput = {
  orderIds: string[];
  method: CounterPaymentMethod;
  amount: number;
};

export type ReceivePayLaterResult = { orders: number; amount: number };

/** GET /orders/pay-later sorts (allowlisted). */
export type PayLaterSort = "createdAt:asc" | "createdAt:desc" | "amountDue:desc" | "amountDue:asc";

/** POST /orders/:id/pay-later: who to charge, when the order lacks it or it is corrected. */
export type PayLaterInput = { name?: string; phone?: string };

/** POST /orders/:id/items: items added to an order still in the queue. */
export type AddOrderItemsInput = {
  lines: OrderLineInput[];
  /** Received now: how. Left out: on the card machine, or at pickup. */
  counterMethod?: CounterPaymentMethod;
  /** With `counterMethod`: what the cashier showed and took (all that is due after adding). */
  amount?: number;
};

/** POST /orders/:id/payment ("Receber pagamento"). */
export type ReceivePaymentInput = {
  method: CounterPaymentMethod;
  /** The amount the cashier saw and took: refused (409 E_AMOUNT_CHANGED) if what is due changed. */
  amount?: number;
};

/** Tile colors of an ingredient's badge (the web maps each to its classes). */
export type IngredientIconColor =
  | 'gray'
  | 'red'
  | 'orange'
  | 'amber'
  | 'yellow'
  | 'lime'
  | 'green'
  | 'teal'
  | 'sky'
  | 'blue'
  | 'violet'
  | 'pink';

/**
 * How an ingredient shows at a glance: emoji on a colored tile, plus a short
 * tag ("CAT", "MUS") where ingredients share an emoji. Already resolved: the
 * manager's picks over the suggestion for the name.
 */
export type IngredientBadge = { emoji: string | null; color: IngredientIconColor; label: string | null };

export type Ingredient = {
  id: number;
  storeId: string;
  name: string;
  unit: IngredientUnit;
  /** The manager's picks; null = automatic from the name (follows renames). */
  icon: string | null;
  iconColor: IngredientIconColor | null;
  /** Up to 3 letters or digits; false = no tag, null = automatic. */
  iconLabel: string | false | null;
  /** What to show. */
  badge: IngredientBadge;
  stockQuantity: number;
  minStock: number;
  isLowStock: boolean;
  /** Recipe quantity, when listed as part of a recipe. */
  quantity?: number;
  /** How many recipes (items and add-ons) use it; in the panel's list. */
  recipeCount?: number;
  /** Whether it has any stock movement (its unit is then fixed); in the panel's list. */
  hasHistory?: boolean;
  createdAt: string;
  updatedAt: string;
};

export type StockMovement = {
  id: number;
  storeId: string;
  ingredientId: number;
  type: StockMovementType;
  /** Signed: positive adds stock. */
  quantity: number;
  orderId: string | null;
  /** The order's number, for consumptions and reversals. */
  orderNumber: number | null;
  userId: string | null;
  /** Who recorded a manual entry. */
  userName: string | null;
  note: string | null;
  createdAt: string;
};

/** A kitchen batch: identical units to make together. */
export type ProductionBatch = {
  key: string;
  name: string;
  addons: string[];
  /** The same add-ons by group, for the screen: the group once, then its picks; null = outside a group. */
  addonGroups: { group: string | null; items: string[] }[];
  notes: string | null;
  /** What was written about the whole order at the checkout (the batch is then only its units). */
  orderNotes: string | null;
  quantity: number;
  units: {
    orderId: string;
    orderNumber: number;
    lineId: number;
    quantity: number;
    /** Sold by a partner (ADR 0024): their name on the ticket. */
    partnerName: string | null;
    /** Someone asked a manager to cancel the order: hold it. */
    cancelRequested: boolean;
  }[];
  /** Total ingredients for the whole batch. */
  ingredients: { name: string; unit: IngredientUnit; badge: IngredientBadge; quantity: number }[];
};

/** GET /public/menu[/:slug]: what customers see (no private store fields). */
/** GET /public/stores: menus to list in the sitemap. */
export type PublicStoreListing = { slug: string; isDefault: boolean; updatedAt: string };

export type PublicMenu = {
  store: {
    id: string;
    name: string;
    slug: string;
    status: 'open' | 'closed' | 'maintenance';
    isOpen: boolean;
    /** On a schedule: when it closes (if open) / opens next (if closed), ISO. */
    closesAt: string | null;
    opensAt: string | null;
    /** The weekly schedule when the store follows one. */
    openingHours: OpeningInterval[] | null;
    description: string | null;
    address: string | null;
    phone: string | null;
    instagramUrl: string | null;
    ifoodUrl: string | null;
    bannerUrl: string | null;
    bannerBlur: string | null;
    photoUrl: string | null;
    photoBlur: string | null;
    pickupEtaMinutes: number;
    /** How long a new order takes now ("Pronto em ~12 min agora"); `GET /public/menu/:slug/wait` refreshes it. */
    wait: WaitEstimate;
    /** Served at "/"; its /<slug> page is a duplicate (canonical "/"). */
    isDefault: boolean;
    updatedAt: string;
    /** Checkout options, online first. */
    paymentMethods: CheckoutPaymentMethod[];
    /** Card fee the customer pays on top online; null: none. */
    cardFees: CardFees | null;
    /** WhatsApp of the store (ADR 0025). */
    whatsapp: {
      /** History sign-in ways; null: the store doesn't offer it. */
      login: { message: boolean; code: boolean } | null;
    };
  };
  categories: PublicMenuCategory[];
};

export type PublicMenuCategory = {
  id: number;
  name: string;
  description: string | null;
  items: PublicMenuItem[];
};

export type PublicOptionGroup = {
  id: string;
  name: string;
  /** 0 = optional; the order needs at least this many. */
  minChoices: number;
  maxChoices: number;
  /** The same option may be picked more than once (counted with −/+). */
  allowRepeat: boolean;
  /**
   * Price by pick order (the nth pick, in the order chosen, costs the nth
   * price; the last repeats), instead of the options' `price`. Null: per option.
   */
  pickPrices: number[] | null;
  options: PublicMenuAddon[];
};

/** A "Leve N, pague M" on the menu (ADR 0029). */
export type MenuBundle = {
  id: string;
  name: string;
  buyQuantity: number;
  payQuantity: number;
  /** "Leve 3, pague 2". */
  label: string;
  /** When it stops next; null: no end. */
  endsAt: string | null;
};

export type PublicMenuItem = {
  id: string;
  name: string;
  description: string | null;
  /** What it costs now: a running promotion's price when there is one (ADR 0029). */
  price: number;
  /** The price before the promotion; null: none running. */
  listPrice: number | null;
  promotion: {
    name: string;
    /** "-20%", "-R$ 2,00". */
    label: string;
    /** When it stops next (today's hours or its last day); null: no end. */
    endsAt: string | null;
  } | null;
  /** "Leve N, pague M" running on it: worked out on the whole bag (`lib/bundles.ts`). */
  bundles: MenuBundle[];
  photoUrl: string | null;
  photoBlur: string | null;
  /** False when switched off or (with stock tracking) out of an ingredient. */
  isAvailable: boolean;
  /** Units the stock still makes (stores that track stock, items with a recipe); null = no limit. */
  stockLeft: number | null;
  /** One of today's best sellers ("Mais pedido hoje"). */
  popularToday: boolean;
  /** Added in the last two weeks, after the store's opening menu ("Novo"). */
  isNew: boolean;
  addons: PublicMenuAddon[];
  /** Choice groups the customer fills in, in order (options are add-ons). */
  optionGroups: PublicOptionGroup[];
};

export type PublicMenuAddon = {
  id: string;
  name: string;
  description: string | null;
  price: number;
  photoUrl: string | null;
  /** Blurred preview of the photo (data URL), shown while it loads. */
  photoBlur: string | null;
  isAvailable: boolean;
  /** Like the item's: null = no limit. */
  stockLeft: number | null;
};

/** GET /stores/:id/customers?search= (POS autocomplete). */
export type CustomerSuggestion = {
  id: string;
  name: string;
  /** Digits with country code (55...). */
  phone: string;
  ordersCount: number;
  lastOrderAt: string | null;
};

/* ---------------------- Mercado Pago Point (ADR 0020) ---------------------- */

/** How the card machine charges. */
export type PointPaymentType = 'credit_card' | 'debit_card' | 'qr';

/** GET /stores/:id/point: what the POS needs. */
export interface PointConfig {
  /** Mercado Pago is set up (or the development fake). */
  available: boolean;
  /** Machines turned on for this store. */
  terminals: { id: string; name: string }[];
  paymentTypes: PointPaymentType[];
  maxInstallments: number;
  printTicket: boolean;
  /**
   * A POS order charged on the machine reaches the kitchen only once it is
   * approved (`pending_payment` until then); off, it goes at once.
   */
  kitchenAfterPayment: boolean;
}

/** GET /stores/:id/point/terminals: every machine of the Mercado Pago account. */
export interface PointTerminalListing {
  id: string;
  /** "NEWLAND N950" */
  model: string;
  serial: string;
  /** PDV: takes charges from the system; STANDALONE: amounts typed on it. */
  operatingMode: 'PDV' | 'STANDALONE' | 'UNDEFINED' | string;
  posId: number | null;
  enabled: boolean;
  name: string | null;
  /** Lent to this partner (ADR 0024); null: the store's own. */
  partnerId: string | null;
}

export interface PointSettingsInput {
  paymentTypes: PointPaymentType[];
  maxInstallments: number;
  printTicket: boolean;
  kitchenAfterPayment?: boolean;
}

export interface PointChargeInput {
  terminalId?: string;
  /** How the machine charges (the store's types and limits hold). */
  paymentType: PointPaymentType;
  installments?: number;
}

/** One charge for several "pagar depois" orders of a customer, all handed over (ADR 0031). */
export interface PointBatchInput extends PointChargeInput {
  /** Two or more. */
  orderIds: string[];
  /** The total on screen: 409 `E_AMOUNT_CHANGED` if what is due changed. */
  amount: number;
}

/**
 * A charge for several orders: it pays all of them, or goes back whole
 * (`approved` with `statusDetail` `not_needed`: none was paid by it). Listed
 * before Mercado Pago has it: `pending` with the detail `sending`.
 */
export interface PointBatchCharge extends Omit<PointCharge, 'order'> {
  /** Tells it from a `PointCharge`. */
  order: null;
  customerName: string;
  /** Each order and its part of the charge. */
  orders: { id: string; number: number; amount: number }[];
}

/** GET /stores/:id/point/charges: waiting on the store's machines. */
export type AnyPointCharge = PointCharge | PointBatchCharge;

/** A charge sent to a machine; the POS follows it until it settles. */
export interface PointCharge {
  id: string;
  /** The order it charges (the POS lists waiting charges by order). */
  order: { id: string; number: number; total: number; customerName: string };
  /** The store's name for the machine ("Balcão"). */
  terminalName: string | null;
  /** The order already had this charge waiting: picked up again, nothing new sent. */
  resumed: boolean;
  status: 'pending' | 'approved' | 'rejected' | 'expired' | 'refunded';
  /** Mercado Pago's reason (canceled_on_terminal, insufficient_amount…). */
  statusDetail: string | null;
  terminalId: string | null;
  amount: number;
  expiresAt: string | null;
  createdAt: string;
  /** The development fake: the POS shows "Simular". */
  simulated: boolean;
}
