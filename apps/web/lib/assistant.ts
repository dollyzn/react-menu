import { businessToday } from "@/lib/report-period";
import type { UIMessage } from "ai";
import {
  Ban,
  Boxes,
  CalendarClock,
  CalendarSearch,
  ChefHat,
  ChartNoAxesColumn,
  ClipboardList,
  HandCoins,
  LayoutDashboard,
  ListPlus,
  type LucideIcon,
  ListChecks,
  Banknote,
  CircleCheck,
  PackageCheck,
  Package,
  PackagePlus,
  Pencil,
  Power,
  ReceiptText,
  Store,
  Timer,
  TrendingUp,
  Handshake,
  BellRing,
  MessageCircle,
  BadgePercent,
  TicketPercent,
  CirclePause,
} from "lucide-react";
import type {
  AssistantApprovalPreview,
  AssistantMessageMetadata,
  AssistantProvider,
  AssistantToolName,
  AssistantTools,
  StoreRole,
} from "@react-menu/contracts";
import { compressImage } from "@/lib/image-compress";

/** The assistant's messages: metadata, the approval cards' data and the tools. */
export type AssistantUIMessage = UIMessage<
  AssistantMessageMetadata,
  { approval: AssistantApprovalPreview & { state?: unknown } },
  AssistantTools
>;
export type AssistantPart = AssistantUIMessage["parts"][number];
export type AssistantToolPart = Extract<AssistantPart, { type: `tool-${string}` }>;

export const isToolPart = (part: AssistantPart): part is AssistantToolPart => part.type.startsWith("tool-");
export const toolNameOf = (part: AssistantToolPart) => part.type.slice(5) as AssistantToolName;

/** How each tool reads in the steps: running, done, and its icon. */
export const TOOL_LABELS: Record<AssistantToolName, { running: string; done: string; icon: LucideIcon }> = {
  sales_summary: { running: "Consultando as vendas", done: "Consultou as vendas", icon: ChartNoAxesColumn },
  item_sales: { running: "Consultando as vendas do item", done: "Consultou as vendas do item", icon: TrendingUp },
  stock_forecast: { running: "Calculando o estoque", done: "Calculou o estoque", icon: Boxes },
  orders_now: { running: "Olhando o quadro de pedidos", done: "Olhou o quadro de pedidos", icon: ClipboardList },
  find_orders: { running: "Buscando no histórico", done: "Buscou no histórico", icon: CalendarSearch },
  pay_later_open: { running: "Consultando o fiado", done: "Consultou o fiado", icon: HandCoins },
  menu_items: { running: "Lendo o cardápio", done: "Leu o cardápio", icon: Package },
  update_items: { running: "Alterando itens", done: "Alterou itens", icon: Pencil },
  update_addons: { running: "Alterando adicionais", done: "Alterou adicionais", icon: Pencil },
  record_stock: { running: "Lançando no estoque", done: "Lançou no estoque", icon: PackagePlus },
  create_menu_items: { running: "Criando itens", done: "Criou itens", icon: ListPlus },
  store_status: { running: "Vendo se a loja está aberta", done: "Viu a situação da loja", icon: Store },
  today_overview: { running: "Olhando o dia de hoje", done: "Olhou o dia de hoje", icon: LayoutDashboard },
  order_details: { running: "Abrindo o pedido", done: "Abriu o pedido", icon: ReceiptText },
  update_item_details: { running: "Alterando o item", done: "Alterou o item", icon: Pencil },
  option_groups: { running: "Lendo os grupos de escolha", done: "Leu os grupos de escolha", icon: ListChecks },
  update_option_group: { running: "Alterando o grupo", done: "Alterou o grupo", icon: ListChecks },
  create_option_group: { running: "Criando o grupo", done: "Criou o grupo", icon: ListChecks },
  create_addons: { running: "Cadastrando adicionais", done: "Cadastrou adicionais", icon: ListPlus },
  recipes: { running: "Lendo as receitas", done: "Leu as receitas", icon: Boxes },
  set_recipe: { running: "Ajustando receitas", done: "Ajustou receitas", icon: Pencil },
  update_item_extras: { running: "Mudando os extras dos itens", done: "Mudou os extras dos itens", icon: ListChecks },
  set_store_status: { running: "Mudando o status da loja", done: "Mudou o status da loja", icon: Power },
  set_pickup_time: { running: "Mudando o tempo de retirada", done: "Mudou o tempo de retirada", icon: Timer },
  set_opening_hours: { running: "Mudando o horário de funcionamento", done: "Mudou o horário de funcionamento", icon: CalendarClock },
  cancel_order: { running: "Cancelando o pedido", done: "Cancelou o pedido", icon: Ban },
  kitchen_queue: { running: "Olhando a fila da cozinha", done: "Olhou a fila da cozinha", icon: ChefHat },
  mark_order_ready: { running: "Marcando o pedido como pronto", done: "Marcou o pedido como pronto", icon: CircleCheck },
  receive_payment: { running: "Registrando o pagamento", done: "Registrou o pagamento", icon: Banknote },
  deliver_order: { running: "Entregando o pedido", done: "Entregou o pedido", icon: PackageCheck },
  adjust_order_total: { running: "Mudando o valor do pedido", done: "Mudou o valor do pedido", icon: BadgePercent },
  mark_pay_later: { running: "Deixando para pagar depois", done: "Deixou para pagar depois", icon: HandCoins },
  receive_pay_later: { running: "Recebendo o fiado", done: "Recebeu o fiado", icon: HandCoins },
  partners: { running: "Consultando os parceiros", done: "Consultou os parceiros", icon: Handshake },
  cancel_requests: { running: "Vendo os pedidos de cancelamento", done: "Viu os pedidos de cancelamento", icon: Ban },
  settle_partner_commission: { running: "Registrando a comissão paga", done: "Registrou a comissão paga", icon: HandCoins },
  answer_cancel_request: { running: "Respondendo o cancelamento", done: "Respondeu o cancelamento", icon: Ban },
  whatsapp_status: { running: "Olhando o WhatsApp", done: "Olhou o WhatsApp", icon: MessageCircle },
  update_whatsapp_settings: { running: "Mudando os avisos do WhatsApp", done: "Mudou os avisos do WhatsApp", icon: BellRing },
  discounts: { running: "Olhando promoções e cupons", done: "Olhou promoções e cupons", icon: BadgePercent },
  create_promotion: { running: "Criando a promoção", done: "Criou a promoção", icon: BadgePercent },
  create_coupon: { running: "Criando o cupom", done: "Criou o cupom", icon: TicketPercent },
  pause_discount: { running: "Pausando ou retomando", done: "Pausou ou retomou", icon: CirclePause },
};

/** The panel screen of a path (`/app/stores/:id/reports` → "Relatórios"), for the assistant's context. */
const PAGES: Record<string, string> = {
  "": "Loja",
  overview: "Visão geral",
  orders: "Pedidos",
  pos: "PDV",
  kitchen: "Cozinha",
  conversations: "Conversas",
  categories: "Categorias",
  items: "Itens",
  addons: "Adicionais",
  "option-groups": "Grupos de escolha",
  inventory: "Estoque",
  reports: "Relatórios",
  members: "Equipe",
  partners: "Parceiros",
  promotions: "Promoções e cupons",
};

/** The store page's tabs (`?aba=`), named in the context like "Loja · WhatsApp". */
const STORE_TABS: Record<string, string> = {
  perfil: "Perfil",
  cardapio: "Cardápio",
  funcionamento: "Funcionamento",
  pagamentos: "Pagamentos",
  whatsapp: "WhatsApp",
  assistente: "Assistente",
};

export function pageOf(pathname: string, tab?: string | null) {
  const match = pathname.match(/\/app\/stores\/[^/]+\/?([^/?#]*)/);
  if (!match) return null;
  // Own keys only: "/constructor" isn't a screen, nor "?aba=constructor" a tab.
  const page = Object.hasOwn(PAGES, match[1]) ? PAGES[match[1]] : null;
  return page === "Loja" && tab && Object.hasOwn(STORE_TABS, tab) ? `Loja · ${STORE_TABS[tab]}` : page;
}

/** Questions per screen; managers see these, attendants only theirs (`ATTENDANT`). */
const BY_PAGE: Record<string, string[]> = {
  Relatórios: [
    "Como foram as vendas desta semana comparadas à anterior?",
    "Qual o horário de pico de sábado?",
    "Qual item mais cresceu este mês?",
    "Quanto vendi no último fim de semana?",
    "Qual dia da semana vende mais?",
  ],
  "Visão geral": ["Como está o dia até agora?", "O que mais vendeu hoje?", "Hoje está melhor que a semana passada?"],
  Estoque: [
    "O que pode acabar no sábado?",
    "Quais insumos estão abaixo do mínimo?",
    "Quanto preciso comprar para o fim de semana?",
  ],
  Itens: [
    "Quais itens estão pausados?",
    "Aumenta R$ 1 em todos os pastéis doces",
    "Escreve descrições para os itens sem descrição",
    "Quais itens venderam menos este mês?",
  ],
  Categorias: ["Quais categorias vendem mais?", "Quais itens estão pausados?"],
  Adicionais: ["Quais adicionais mais vendem?", "Quais itens oferecem bacon?"],
  "Grupos de escolha": [
    "Quais grupos de escolha cada pastel usa?",
    "Deixa o queijo opcional nos pastéis Premium",
    "Coloca os opcionais (orégano e alho) nas tirinhas",
  ],
  Pedidos: [
    "Tem pedido atrasado agora?",
    "Quem está com fiado em aberto?",
    "Aumenta o tempo de retirada para 30 minutos",
    "Quais pedidos estão prontos?",
    "O que falta fazer na cozinha?",
  ],
  Cozinha: ["O que falta fazer na cozinha?", "Tem pedido atrasado agora?", "Aumenta o tempo de retirada para 30 minutos"],
  Loja: ["A loja está aberta?", "Fecha a loja agora", "Qual o tempo de retirada agora?"],
  "Loja · Funcionamento": [
    "Qual o horário de funcionamento?",
    "Abre também no domingo, das 18h às 23h",
    "Fecha na segunda-feira",
    "Qual o tempo de retirada agora?",
  ],
  "Loja · WhatsApp": [
    "Como está o WhatsApp da loja?",
    "Alguma mensagem falhou hoje?",
    "Quais avisos os clientes recebem?",
    "Desliga o aviso de pedido entregue",
  ],
  Parceiros: [
    "Quanto cada parceiro vendeu este mês?",
    "Quanto devo de comissão aos parceiros?",
    "Tem cancelamento de parceiro esperando?",
    "Marca como paga a comissão do Açaí até ontem",
  ],
  "Promoções e cupons": [
    "Quais promoções e cupons estão ativos?",
    "Quanto o cupom mais usado já descontou?",
    "Cria 15% nos pastéis doces de segunda a sexta, das 14h às 17h",
    "Cria um cupom de boas-vindas de 10% só no primeiro pedido",
    "Quanto dei de desconto este mês?",
  ],
  PDV: ["Tem pedido atrasado agora?", "Quais itens estão pausados?", "A loja está aberta?"],
};

const MANAGER_GENERAL = [
  "Como está o dia até agora?",
  "Quanto vendi nos últimos 7 dias?",
  "O que pode acabar no sábado?",
  "Quem está com fiado em aberto?",
  "Tem pedido atrasado agora?",
  "Quais itens mais venderam no mês?",
  "Qual o horário de pico de sábado?",
  "Quais insumos estão abaixo do mínimo?",
  "Quais itens estão pausados?",
  "Quais grupos de escolha cada pastel usa?",
  "Quanto devo de comissão aos parceiros?",
  "Como está o WhatsApp da loja?",
  "Quais promoções e cupons estão ativos?",
];

/** Attendants: what their tools answer (orders now, the menu, whether it's open). */
const ATTENDANT = [
  "Tem pedido atrasado agora?",
  "Quais pedidos estão prontos?",
  "A loja está aberta?",
  "Quais itens estão pausados?",
  "Quais sabores de pastel doce temos?",
  "Qual o preço do pastel de carne?",
];

/** A stable shuffle (the same seed, the same order: no reshuffle on every render). */
function shuffled<T>(list: T[], seed: number) {
  const rows = [...list];
  let state = Math.floor(seed * 2 ** 31) || 1;
  for (let index = rows.length - 1; index > 0; index--) {
    state = (state * 48271) % 2147483647;
    const other = state % (index + 1);
    [rows[index], rows[other]] = [rows[other], rows[index]];
  }
  return rows;
}

/**
 * One-tap questions for the screen the person is on: the screen's first,
 * then a varied pick of the rest (`seed` fixes the pick for a conversation).
 */
export function suggestionsFor(page: string | null, role: StoreRole | null, seed = 0): string[] {
  if (role !== "manager") return shuffled(ATTENDANT, seed).slice(0, 5);
  // A store page tab without its own ("Loja · Perfil") gets the store page's.
  const own = page ? (BY_PAGE[page] ?? BY_PAGE[page.split(" · ")[0]]) : undefined;
  const forPage = shuffled(own ?? [], seed).slice(0, 3);
  return [...new Set([...forPage, ...shuffled(MANAGER_GENERAL, seed + 0.5)])].slice(0, 6);
}

export const PROVIDERS: { value: AssistantProvider; label: string; keyHint: string; keyUrl: string }[] = [
  { value: "anthropic", label: "Claude (Anthropic)", keyHint: "sk-ant-…", keyUrl: "https://console.anthropic.com/settings/keys" },
  { value: "openai", label: "ChatGPT (OpenAI)", keyHint: "sk-…", keyUrl: "https://platform.openai.com/api-keys" },
  { value: "google", label: "Gemini (Google)", keyHint: "AIza…", keyUrl: "https://aistudio.google.com/apikey" },
];

/**
 * Recommended models per provider; the settings also list what the store's
 * key can use (asked to the provider), and any other id can be typed.
 */
export const MODEL_SUGGESTIONS: Record<AssistantProvider, { id: string; name: string; note: string }[]> = {
  anthropic: [
    { id: "claude-opus-5-5", name: "Claude Opus 5.5", note: "Mais capaz" },
    { id: "claude-sonnet-5-5", name: "Claude Sonnet 5.5", note: "Equilíbrio entre qualidade e custo" },
    { id: "claude-haiku-5-5", name: "Claude Haiku 5.5", note: "Mais rápido e barato" },
  ],
  openai: [
    { id: "gpt-6.2-sol", name: "GPT-6.2 Sol", note: "Equilíbrio entre qualidade e custo" },
    { id: "gpt-6.1-terra", name: "GPT-6.1 Terra", note: "Bom e mais barato" },
    { id: "gpt-6-luna", name: "GPT-6 Luna", note: "Mais rápido e barato" },
  ],
  google: [
    { id: "gemini-3.8-flash", name: "Gemini 3.8 Flash", note: "Equilíbrio entre qualidade e custo" },
    { id: "gemini-4-hydrogen", name: "Gemini 4 Hydrogen", note: "Geração 4, preço intermediário" },
    { id: "gemini-3.5-flash-lite", name: "Gemini 3.5 Flash-Lite", note: "Mais rápido e barato" },
  ],
};

/** The API's message out of an RTK Query error (`data.message`). */
export function apiErrorText(error: unknown) {
  const data = (error as { data?: { message?: string } } | undefined)?.data;
  return data?.message ?? "Não foi possível falar com o provedor. Tente de novo.";
}

/** A photo for the assistant: resized like menu photos, as a data URL (the API keeps it in the conversation). */
export async function photoPart(file: File) {
  const blob = await compressImage(file, { maxSide: 1568 });
  const url = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
  return { type: "file" as const, mediaType: blob.type, url, filename: file.name };
}

/** The API's message out of a failed chat request (its body is the JSON error). */
export function chatErrorText(error: Error | undefined) {
  if (!error) return null;
  try {
    const body = JSON.parse(error.message) as { message?: string; code?: string };
    if (body.message) return body.message;
  } catch {
    // Not JSON: a network failure.
  }
  return /fetch|network/i.test(error.message)
    ? "Sem conexão com o servidor. Verifique a internet e tente de novo."
    : "Algo deu errado. Tente de novo.";
}

/**
 * What the panel remembers per person and store on this browser: model, mode,
 * the open conversation and when it was last used (`conversationAt`, ISO).
 */
export type AssistantPrefs = {
  model?: string | null;
  effort?: "fast" | "deep";
  conversationId?: string | null;
  conversationAt?: string | null;
};

/** A conversation left this long opens as a new one (the old one stays in the history). */
export const STALE_CONVERSATION_MS = 3 * 60 * 60 * 1000;
/** The business day turns at 5am: a store open past midnight is still on the same day. */
const DAY_TURNS_MS = 5 * 60 * 60 * 1000;
const businessDay = (ms: number) => businessToday(new Date(ms - DAY_TURNS_MS));

type When = string | number | null | undefined;
const msOf = (at: When) => {
  const ms = typeof at === "string" ? Date.parse(at) : at;
  return ms === null || ms === undefined || Number.isNaN(ms) ? null : ms;
};

/**
 * Last used over 3 hours ago, or on another business day: the panel starts a
 * new conversation. Given several times (this browser's and the API's), the
 * latest counts; a time ahead of this device's clock (a clock behind the
 * API's) counts as now.
 */
export function conversationIsStale(at: When | When[], now = Date.now()) {
  const times = (Array.isArray(at) ? at : [at]).map(msOf).filter((ms): ms is number => ms !== null);
  if (!times.length) return false;
  const ms = Math.min(Math.max(...times), now);
  return now - ms > STALE_CONVERSATION_MS || businessDay(ms) !== businessDay(now);
}

/**
 * A conversation this long makes each question cost more (the API already
 * reads its start light): the chat offers a new one. Questions from when the
 * API starts lightening old turns (its `KEEP_TURNS` + `BLOCK`), or a context
 * this big.
 */
export const LONG_CONVERSATION = { questions: 10, contextTokens: 40_000 };

/** `scope` is `<userId>:<storeId>`. */
const prefsKey = (scope: string) => `assistant:${scope}`;

export function readAssistantPrefs(scope: string): AssistantPrefs {
  try {
    return JSON.parse(window.localStorage.getItem(prefsKey(scope)) ?? "{}") as AssistantPrefs;
  } catch {
    return {};
  }
}

export function writeAssistantPrefs(scope: string, patch: AssistantPrefs) {
  try {
    window.localStorage.setItem(prefsKey(scope), JSON.stringify({ ...readAssistantPrefs(scope), ...patch }));
  } catch {
    // Private mode or full storage: the choice lasts until the page reloads.
  }
}
