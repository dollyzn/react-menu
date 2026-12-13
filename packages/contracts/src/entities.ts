import type { PartnerMemberRole } from './partners.ts';
import type { AssistantModelChoice, AssistantProvider } from './assistant.ts';
/**
 * Serialized shapes of the Lucid models (camelCase, dates as ISO strings).
 * Keep in sync with apps/api/app/models/*.
 */

export type StoreStatus = 'open' | 'closed' | 'maintenance';
/** `partner`: sells the menu outside the store, in the partner area only (ADR 0024). */
export type StoreRole = 'manager' | 'attendant' | 'kitchen' | 'partner';
export type UserStatus = 'active' | 'inactive' | 'suspended';

export type Store = {
  id: string;
  name: string;
  status: StoreStatus;
  address: string | null;
  instagramUrl: string | null;
  ifoodUrl: string | null;
  bannerUrl: string | null;
  /** Blurred previews (data URLs) of the banner and the logo, shown while they load. */
  bannerBlur: string | null;
  photoUrl: string | null;
  photoBlur: string | null;
  slug: string;
  isDefault: boolean;
  phone: string | null;
  description: string | null;
  /** Average minutes from order to pickup: the estimate until the kitchen has a pace (then `WaitEstimate`). */
  pickupEtaMinutes: number;
  /** Minutes of frying after the kitchen marks a pastry done, added to the live wait. */
  fryMinutes: number;
  /** An order in the queue or being made this long without moving pulses on the board (null: off). */
  stalledAfterMinutes: number | null;
  /** When true, stock is tracked and can make items unavailable. */
  inventoryEnabled: boolean;
  counterPaymentEnabled: boolean;
  /** How much attendants may take off an order by hand, percent of its subtotal (0: managers only). */
  attendantDiscountLimit: number;
  /** Kitchen groups identical pastries from up to this many later orders (0 = arrival order). */
  kitchenBatchLookahead: number;
  /** True when Mercado Pago credentials are configured (never exposed). */
  mercadoPagoEnabled: boolean;
  /** True when the store assistant has a model with its provider's key (keys are never exposed). */
  assistantEnabled: boolean;
  /** Providers with a saved key. */
  assistantProviders: AssistantProvider[];
  /** Models offered in the chat, and the one it starts with ("openai:gpt-6.2-sol"). */
  assistantModels: AssistantModelChoice[];
  assistantDefaultModel: string | null;
  /** Public key for the in-app card form (safe to expose). */
  mercadoPagoPublicKey: string | null;
  /** Card installments offered at checkout (1 = à vista). */
  maxInstallments: number;
  /** Online checkout: the customer pays the card fee on top (percent per type). */
  cardFeeEnabled: boolean;
  cardCreditFeePercent: number;
  cardDebitFeePercent: number;
  /** Opens and closes by itself following `openingHours`. */
  scheduleEnabled: boolean;
  openingHours: OpeningInterval[];
  /** "Close now" on a schedule: closed until this moment (ISO). */
  closedUntil: string | null;
  /** Open right now (status, schedule and "close now" together). */
  isOpen: boolean;
  /** On a schedule: when it closes (if open) / opens next (if closed), ISO. */
  closesAt: string | null;
  opensAt: string | null;
  createdAt: string;
  updatedAt: string;
  categories?: Category[];
  addons?: Addon[];
};

export type Category = {
  id: number;
  storeId: string;
  name: string;
  description: string | null;
  order: number;
  /** False for drinks and ready-made products: they skip the kitchen. */
  requiresPreparation: boolean;
  itemsCount?: number;
  createdAt: string;
  updatedAt: string;
  items?: Item[];
};

export type Item = {
  id: string;
  categoryId: number;
  name: string;
  description: string | null;
  /** Decimal(10,2) serialized as a number. */
  price: number;
  photoUrl: string | null;
  /** Blurred preview of the photo (data URL), shown while it loads. */
  photoBlur: string | null;
  views: number;
  order: number;
  /** Manual "sold out" switch. */
  isAvailable: boolean;
  addonsCount?: number;
  createdAt: string;
  updatedAt: string;
  category?: Category;
  addons?: Addon[];
  /** Choice groups, in display order. */
  optionGroups?: OptionGroup[];
};

export type Addon = {
  id: string;
  storeId: string;
  name: string;
  description: string | null;
  price: number;
  photoUrl: string | null;
  /** Blurred preview of the photo (data URL), shown while it loads. */
  photoBlur: string | null;
  isAvailable: boolean;
  createdAt: string;
  updatedAt: string;
};

export type Permission = {
  id: number;
  name: string;
  label: string;
  category: string | null;
};

export type Role = {
  id: number;
  name: string;
  permissions: Permission[];
};

export type User = {
  id: string;
  roleId: number | null;
  name: string | null;
  firstName: string | null;
  email: string;
  phone: string | null;
  avatarUrl: string | null;
  /** Blurred preview of the uploaded avatar (data URL), shown while it loads. */
  avatarBlur: string | null;
  status: UserStatus;
  superUser: boolean;
  /** An authenticator app is set up (otherwise sign-ins get an e-mail code). */
  twoFactorEnabled: boolean;
  /** When they proved the address (invite/reset link, e-mail code, Google). */
  emailVerifiedAt: string | null;
  createdAt: string;
  updatedAt: string;
  role?: Role | null;
  stores?: Store[];
};

/**
 * The second step of a sign-in (POST /auth/login answers it instead of the
 * user, unless the device is trusted): a 6-digit code by e-mail, or the
 * authenticator app's.
 */
export type TwoFactorChallenge = {
  method: "email" | "totp";
  /** "a•••@gmail.com" (e-mail codes only). */
  emailHint: string | null;
  expiresAt: string;
  /** When "Reenviar" works again (e-mail codes only). */
  resendAt: string | null;
};

/** POST /auth/login: signed in, or the second step to go. */
export type LoginResult = { user: SessionUser } | { twoFactor: TwoFactorChallenge };

/** GET /account/two-factor. */
export type TwoFactorStatus = {
  enabled: boolean;
  enabledAt: string | null;
  recoveryCodesLeft: number;
};

/** `data.user` of POST /auth/login and GET /auth/me. */
export type SessionUser = Omit<User, 'role' | 'stores'> & {
  role: Role | null;
  /** Each store the user belongs to, with their role in it. */
  stores: (Store & { role: StoreRole; partnerRole?: PartnerMemberRole | null })[];
  tokenExpiresAt: string | null;
};

/** GET /account/sessions: one signed-in browser of the user. */
export type AccountSession = {
  id: number;
  /** The session this request came from ("Este dispositivo"). */
  current: boolean;
  /** "Chrome 141", from the user agent (null when unknown). */
  browser: string | null;
  /** "Windows 10", "iOS 18.1". */
  os: string | null;
  device: "desktop" | "mobile" | "tablet";
  ipAddress: string | null;
  /** The sign-in this session comes from (kept across renewals). */
  signedInAt: string;
  lastActiveAt: string;
  expiresAt: string | null;
  /** Signed in with "Confiar neste dispositivo" (no second step there). */
  trusted: boolean;
};

/**
 * One row of a bulk edit (POST /stores/:id/items|addons/bulk-update): the
 * final values plus the `updatedAt` the client saw. A 409 `E_STALE_ROWS`
 * lists in `details.ids` the rows that changed meanwhile (nothing is saved).
 */
export type BulkUpdateChange = {
  id: string;
  updatedAt: string;
  price?: number;
  isAvailable?: boolean;
};

/**
 * A choice group ("Escolha o queijo": 1; "Molhos": até 2). Its options are
 * the store's add-ons, in display order.
 */
export type OptionGroup = {
  id: string;
  storeId: string;
  name: string;
  /** 0 = optional. */
  minChoices: number;
  maxChoices: number;
  /** The same option may be picked more than once (up to the maximum). */
  allowRepeat: boolean;
  /**
   * A word of the item's name the pick replaces on the staff screens
   * ("Queijo": "Pastel de Frango com Catupiry"); null = the name stays.
   */
  replacesInName: string | null;
  /**
   * The pick goes at the end of the item's name on the staff screens
   * ("Pastel de Carne (Cortado ao meio)"). Never with `replacesInName`.
   */
  appendsToName: boolean;
  /**
   * Price by pick order ([3, 5]: the 1st pick R$ 3, every later one R$ 5; the
   * last value repeats), overriding the options' prices. Null: per option.
   */
  pickPrices: number[] | null;
  /** In display order; `groupPrice` is the price in this group (null = the add-on's). */
  options?: (Addon & { groupPrice: number | null })[];
  /** How many items use the group (in the list). */
  itemsCount?: number;
  createdAt: string;
  updatedAt: string;
};

/**
 * One opening interval of the week: `day` 0 (Sunday) … 6 (Saturday), times
 * "HH:mm" in the store's timezone; `closes` before `opens` crosses midnight.
 */
export type OpeningInterval = { day: number; opens: string; closes: string };

/** Social sign-in providers (GET /auth/social/providers lists the configured ones). */
export type SocialProvider = "google" | "twitter" | "facebook";

/** A member of a store's team (GET /stores/:id/members). */
export type StoreMember = {
  id: string;
  name: string | null;
  email: string;
  role: StoreRole;
  /** When they joined the store. */
  since: string;
  /** Invited and hasn't set a password or signed in yet (the invite can be resent). */
  invitePending: boolean;
  /** When the pending invite's link stops working (null when none is pending). */
  inviteExpiresAt: string | null;
  /** Proved the address (accepted the invite, an e-mail code, Google). */
  emailVerified: boolean;
  avatarUrl: string | null;
  avatarBlur: string | null;
  /** Active in the panel in the last couple of minutes. */
  online: boolean;
  lastSeenAt: string | null;
  /** Access to this store switched off by a manager (null: active). */
  disabledAt: string | null;
  /** Platform admin: always has access, can't be switched off here. */
  superUser: boolean;
  /** Role `partner`: the partner they work for (ADR 0024), and their role inside it. */
  partner: { id: string; name: string } | null;
  partnerRole: PartnerMemberRole | null;
};
