import type { OrderStatus } from './orders.ts';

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
export type WhatsAppNoticeKind = 'preparing' | 'ready' | 'completed' | 'cancelled';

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
    /**
     * How the customer turns the notices on (ADR 0025): the message the
     * tracking page's button writes, the answer (the order laid out) and
     * the one when no order in progress came from that number.
     */
    follow: {
      message: string;
      preview: WhatsAppNotice['preview'];
      notFound: WhatsAppNotice['preview'];
    };
    /** The order notices (free text): whether the store sends each, and a preview. */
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
  /** The text with example values (WhatsApp's *bold*) and its link button, if any. */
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
  | 'order_follow'
  | 'chat_reply'
  | 'staff_reply'
  | 'phone_reply';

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
  /** The menu's picture the attendant sends (rendered from the menu of now). */
  menuImageUrl: string;
  today: WhatsAppAttendantPeriod;
  month: WhatsAppAttendantPeriod;
};

export type WhatsAppConversationState = 'bot' | 'human';

/** Who wrote a message of a conversation: the customer, the bot or a person of the store. */
export type WhatsAppConversationAuthor = 'customer' | 'bot' | 'staff';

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
  /** The latest message (in or out) and who wrote it. */
  lastText: string | null;
  lastFrom: WhatsAppConversationAuthor | null;
  /** Who of the team wrote it (`lastFrom` "staff"): "Você:" only for them. */
  lastAuthorId: string | null;
  lastMessageAt: string;
  lastInboundAt: string;
  /** Replies are allowed until then (24 hours after the customer's last message). */
  windowEndsAt: string;
  /** Items in the cart being built. */
  cartUnits: number;
  /** The customer wrote after the store last opened it. */
  unread: boolean;
  /**
   * The customer waits for a person: a person has it (`state` "human") and
   * nobody of the team answered yet; since `waitingSince`, their first
   * message left unanswered.
   */
  waiting: boolean;
  waitingSince: string | null;
  /**
   * Taken off the inbox by the team, until the customer writes again (only a
   * search lists them with the others). POST .../archive takes `seenUpTo`
   * (the customer's last message the panel showed) and answers `false` when
   * a newer one kept it in the inbox.
   */
  archived: boolean;
};

/** `meta` of GET /stores/:storeId/conversations. */
export type WhatsAppConversationsMeta = {
  /** The list's page: the panel grows `perPage` instead of paging. */
  total: number;
  perPage: number;
  currentPage: number;
  lastPage: number;
  /** Outside the archive: customers waiting for a person (`waiting`), and unread ones. */
  waiting: number;
  unread: number;
  /** Archived conversations ("Arquivadas"). */
  archived: number;
};

export type WhatsAppConversationMessage = {
  id: string;
  from: WhatsAppConversationAuthor;
  /** A person of the store: their name ("Celular da loja" for `fromPhone`). */
  author: string | null;
  /**
   * The store wrote it in the WhatsApp Business app on its phone
   * (coexistence): shown, never sent again from the panel; a file goes as
   * its kind and caption only.
   */
  fromPhone: boolean;
  /** What it says (an audio: its transcript; a button: its title). */
  text: string;
  /** The customer sent an audio (its transcript is the text). */
  audio: boolean;
  /** The customer tapped one of our buttons. */
  tapped: boolean;
  /** Edited on WhatsApp (`text` is what it says now). */
  edited: boolean;
  /**
   * Deleted on WhatsApp: the team still sees what it said, marked (empty for
   * the store's own deleted before it was kept).
   */
  deleted: boolean;
  /** Reply buttons under it. */
  buttons: string[];
  /** A link button under it. */
  link: { label: string; url: string } | null;
  /**
   * The message it answers (WhatsApp's quote), ours or the customer's: its
   * id (null when it is older than the messages listed), who wrote it and a
   * piece of it.
   */
  replyTo: {
    id: string | null;
    from: WhatsAppConversationAuthor | null;
    author: string | null;
    text: string;
  } | null;
  /** A button that opens a list of choices (`label`), with the rows' titles. */
  list: { label: string; rows: string[] } | null;
  /** The menu's picture on top (`menuImageUrl`): the welcome's cover. */
  menuImage: boolean;
  /**
   * A page of the menu sent as a photo (`menuImageUrl?pagina=N`), before the
   * carousel; consecutive ones make an album.
   */
  menuPage: number | null;
  /**
   * The menu's pages in a carousel (`menuImageUrl?pagina=1…pages`), each card
   * with the same link button; `text` is the message over them.
   */
  menuCards: { pages: number; label: string; url: string } | null;
  /**
   * The customer's audio or photo, or a photo or document the store sent
   * (`…/attachments/:id`), kept 30 days for the team (ADR 0030):
   * `path` under the API (`stores/:storeId/conversations/:id/media/:n`, the
   * session's cookie), null while it is fetched (`problem` null) or when it
   * isn't there for good (`problem`: too large, failed or not fetched in 15
   * minutes, `expired` after the 30 days). An audio's `transcript` is `done`
   * (in `text`), `pending` or `none` (no key, nothing understood, or gave
   * up); null for photos.
   */
  media: {
    /** A document only goes from the store (sent from Conversas, ADR 0030). */
    kind: 'audio' | 'image' | 'document';
    /** A document's file name; null otherwise. */
    name: string | null;
    path: string | null;
    problem: 'too_large' | 'failed' | 'expired' | null;
    transcript: 'done' | 'pending' | 'none' | null;
  } | null;
  /** Ours that didn't go (failed or skipped): why, in the team's words (retry with POST …/messages/:id/retry). */
  error: string | null;
  /** Ours: WhatsApp's ticks; null for the customer's. */
  status: 'queued' | 'sent' | 'delivered' | 'read' | 'failed' | 'skipped' | null;
  at: string;
};

export type WhatsAppConversationCart = {
  lines: { quantity: number; name: string; details: string[]; total: number }[];
  total: number;
  /** It can't be ordered as is (an item sold out since): why. */
  problem: string | null;
};

export type WhatsAppConversationOrder = {
  id: string;
  number: number;
  status: OrderStatus;
  total: number;
  createdAt: string;
};

/** The customer at the store, for the contact panel (orders not cancelled nor unpaid). */
export type WhatsAppConversationCustomer = {
  /** First message on WhatsApp. */
  firstContactAt: string;
  orders: number;
  spent: number;
  averageTicket: number | null;
  firstOrderAt: string | null;
  lastOrderAt: string | null;
  /** What they order most. */
  favorites: { name: string; quantity: number }[];
};

/**
 * POST /stores/:storeId/conversations/:id/copilot: Pipo reads the
 * conversation for the person answering (the store's assistant model).
 */
export type WhatsAppConversationCopilot = {
  summary: string;
  /** What the team could do now; null when nothing is pending. */
  nextStep: string | null;
  /** Up to 3 answers to send (the composer takes them to be edited). */
  replies: string[];
  /** The model's name. */
  model: string;
  generatedAt: string;
  /** What it read: another `copilotKey` in the detail means the conversation changed since. */
  key: string;
  /** Read before and nothing new since: it cost nothing. */
  cached: boolean;
};

/** GET /stores/:storeId/conversations/:id */
export type WhatsAppConversationDetail = WhatsAppConversationSummary & {
  /** The whole phone ("(11) 91234-5678"): the staff calls or writes back. */
  fullPhone: string;
  /** Oldest first, the last 80. */
  messages: WhatsAppConversationMessage[];
  /** wa.me link to answer from the store's own WhatsApp. */
  chatLink: string;
  /** The bot is answering right now. */
  typing: boolean;
  /** The picture the bot sends as the menu. */
  menuImageUrl: string;
  /** What "Enviar cardápio" sends now (its text, the carousel or the card): the optimistic bubble. */
  menuPreview: Pick<WhatsAppConversationMessage, 'text' | 'link' | 'list' | 'menuImage' | 'menuCards'>;
  /** The order being built here; null when empty. */
  cart: WhatsAppConversationCart | null;
  /** The phone's latest orders at the store. */
  orders: WhatsAppConversationOrder[];
  customer: WhatsAppConversationCustomer;
  /** Pipo can read the conversation (the store has an assistant model). */
  copilot: boolean;
  /** Changes with what Pipo would read: a new message, an edited or deleted one, an audio heard. */
  copilotKey: string;
};

/** POST /stores/:storeId/conversations/:id/messages: a person answers (text, or the menu's card). */
/** A text (`replyTo`: the message it answers, its id in the thread) or the menu. */
export type WhatsAppConversationReplyInput = { text: string; replyTo?: string } | { menu: true };
