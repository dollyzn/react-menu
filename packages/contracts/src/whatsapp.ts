/** WhatsApp Cloud API per store (ADR 0025). */

/**
 * Meta's template review status, MISSING (not created in the WABA) or
 * SUBMITTING (just connected: the job is sending it to Meta).
 */
export type WhatsAppTemplateStatus =
  | 'SUBMITTING'
  | 'APPROVED'
  | 'PENDING'
  | 'REJECTED'
  | 'PAUSED'
  | 'DISABLED'
  | 'IN_APPEAL'
  | 'LIMIT_EXCEEDED'
  | 'ARCHIVED'
  | 'DELETED'
  | 'PENDING_DELETION'
  | 'MISSING';

/** The order notices a store can send, in the order they happen. */
export type WhatsAppNoticeKind = 'received' | 'preparing' | 'ready' | 'completed' | 'cancelled';

export type WhatsAppTemplate = {
  name: string;
  /** What it is for ("Pedido pronto"). */
  label: string;
  status: WhatsAppTemplateStatus;
  /** UTILITY, AUTHENTICATION (Meta may recategorize). */
  category: string | null;
  /** Why it was rejected, or the error creating it. */
  reason: string | null;
};

/** GET /stores/:storeId/whatsapp (managers). */
export type WhatsAppConnection = {
  /** The server has the Tech Provider app configured (or the development fake). */
  available: boolean;
  /** What the browser needs to open Embedded Signup; null when unavailable. */
  signup: {
    appId: string | null;
    configId: string | null;
    graphVersion: string;
    /** Development fake: "Conectar número de teste" instead of Meta's flow. */
    fake: boolean;
  } | null;
  account: {
    displayPhoneNumber: string;
    verifiedName: string | null;
    wabaId: string;
    /** A WhatsApp Business app number also used on the phone. */
    coexistence: boolean;
    /**
     * Coexistence only: Meta's one-time sync of the app's contacts and chat
     * history (within 24 hours of connecting); null for other numbers.
     */
    appSync: {
      contacts: 'pending' | 'done' | 'failed';
      history: 'pending' | 'done' | 'failed';
      error: string | null;
    } | null;
    notifyOrders: boolean;
    customerLogin: boolean;
    /** The attendant that answers customers' messages (ADR 0030). */
    attendant: {
      enabled: boolean;
      /** With the AI (the store's own model), not only by rules. */
      ai: boolean;
      /** One of the store's assistant models; null: its default. */
      model: string | null;
    };
    /** The token stopped working: connect again. */
    broken: boolean;
    lastError: string | null;
    /** Meta refused a message for the payment method (add one in WhatsApp Manager). */
    paymentIssue: boolean;
    /** The order notices: whether the store sends each, its template's review and a preview. */
    notices: WhatsAppNotice[];
    /** The template of "Receber um código" (history sign-in). */
    loginTemplate: WhatsAppTemplate;
    /** The two ways of the history sign-in, with what the customer reads. */
    loginSteps: WhatsAppLoginStep[];
    templatesCheckedAt: string | null;
    connectedAt: string;
  } | null;
};

/** POST /stores/:storeId/whatsapp: what Embedded Signup gave the browser. */
export type WhatsAppConnectInput =
  | {
      code: string;
      /** Both left out when Meta's window message didn't arrive: the API finds them from the token. */
      wabaId?: string;
      phoneNumberId?: string;
      businessId?: string;
      coexistence?: boolean;
    }
  | { fake: true };

export type WhatsAppNotice = {
  kind: WhatsAppNoticeKind;
  label: string;
  /** When it goes out. */
  when: string;
  enabled: boolean;
  template: WhatsAppTemplate;
  /** The text with example values (WhatsApp's *bold*), and its link button, if any. */
  preview: { text: string; button: string | null };
};

export type WhatsAppLoginStep = {
  kind: 'message' | 'code';
  label: string;
  when: string;
  /** Null: no template (a free reply to the customer's own message). */
  template: WhatsAppTemplate | null;
  preview: WhatsAppNotice['preview'];
};

/** PUT /stores/:storeId/whatsapp/settings */
export type WhatsAppSettingsInput = {
  notifyOrders?: boolean;
  customerLogin?: boolean;
  attendantEnabled?: boolean;
  attendantAi?: boolean;
  attendantModel?: string | null;
  notices?: Partial<Record<WhatsAppNoticeKind, boolean>>;
};

export type WhatsAppMessageKind =
  | 'order_received'
  | 'order_preparing'
  | 'order_ready'
  | 'order_completed'
  | 'order_cancelled'
  | 'login_code'
  | 'login_reply'
  | 'chat_reply';

/** GET /stores/:storeId/whatsapp/messages: the last 30 sent through the number. */
export type WhatsAppMessageLog = {
  id: string;
  kind: WhatsAppMessageKind;
  /** The phone, partly hidden. */
  to: string;
  status: 'queued' | 'sent' | 'delivered' | 'read' | 'failed' | 'skipped';
  errorCode: number | null;
  errorTitle: string | null;
  orderNumber: number | null;
  customerName: string | null;
  createdAt: string;
  /** The last status change (sent, delivered, read). */
  updatedAt: string;
};

/** `meta` of GET /stores/:storeId/whatsapp/messages: today's messages per status. */
export type WhatsAppMessagesMeta = {
  today: Record<WhatsAppMessageLog['status'], number>;
};

/** Turns and audios of the attendant in a period, with the AI's estimated US$. */
export type WhatsAppAttendantPeriod = {
  turns: number;
  audios: number;
  /** null: none of the models had a price. */
  cost: number | null;
  /** Some tokens had no price: the cost is short. */
  partial: boolean;
};

/** GET /stores/:storeId/whatsapp/attendant (managers): what the attendant's settings show. */
export type WhatsAppAttendantStatus = {
  /** The store has an assistant model the AI can use (ADR 0023). */
  aiAvailable: boolean;
  /** The models it can choose (the store's assistant models) and the store's default. */
  models: { id: string; name: string }[];
  defaultModel: string | null;
  /** Whose key hears the audios (OpenAI first); null: audios can't be heard. */
  transcription: 'openai' | 'google' | 'fake' | null;
  /** AI turns per store a day; past it, rules only. */
  dailyLimit: number;
  today: WhatsAppAttendantPeriod;
  month: WhatsAppAttendantPeriod;
};

export type WhatsAppConversationState = 'bot' | 'human';

/** GET /stores/:storeId/conversations (front of house): the store's WhatsApp conversations. */
export type WhatsAppConversationSummary = {
  id: string;
  /** The WhatsApp profile's name, when it has one. */
  name: string | null;
  /** The phone, partly hidden. */
  phone: string;
  /** "human": a person has it (the bot keeps quiet) until `humanUntil`. */
  state: WhatsAppConversationState;
  humanUntil: string | null;
  /** Why the bot handed it over. */
  handoffReason: string | null;
  lastText: string | null;
  lastInboundAt: string;
  /** Replies are allowed until then (24 hours after the customer's last message). */
  windowEndsAt: string;
  /** Items in the cart being built. */
  cartUnits: number;
};

export type WhatsAppConversationMessage = {
  id: string;
  /** customer: what they sent (an audio's transcript); bot: the attendant's reply. */
  from: 'customer' | 'bot';
  text: string;
  /** The customer sent an audio (its transcript is the text). */
  audio: boolean;
  at: string;
};

/** GET /stores/:storeId/conversations/:id */
export type WhatsAppConversationDetail = WhatsAppConversationSummary & {
  /** Oldest first, the last 50. */
  messages: WhatsAppConversationMessage[];
  /** wa.me link to answer from the store's own WhatsApp. */
  chatLink: string | null;
};
