import "server-only";
import { ImageResponse } from "next/og";
import type { CheckoutPaymentMethod, PublicMenu, PublicMenuItem } from "@react-menu/contracts";
import { BRAND, dataUrl, fonts } from "./store-og-image";

/**
 * The menu as pictures (ADR 0030): what the WhatsApp attendant sends when
 * a customer asks for the menu. Pages the shape of a phone's screen
 * (1080×1920), so one opened on WhatsApp fills it and reads without
 * zooming; sent one after the other they make an album. Page 1 is the
 * cover (banner, name, how ordering works, today's highlights and what the
 * menu has); the next ones list the items in one column, large. Rendered
 * from the public menu of now (prices, promotions, sold-out items left
 * out), in the panel's look, for any store. Nothing that changes by the
 * minute (the live wait, open or closed): the pages are uploaded to Meta
 * again only when they change. Satori lays it out: flex only, every box
 * with more than one child says `display: flex`, no `inset`.
 */

export const MENU_IMAGE_WIDTH = 1080;
export const MENU_IMAGE_HEIGHT = 1920;
/**
 * WhatsApp's carousel takes up to 10 cards: the items get tighter until
 * the menu fits (`DENSITIES`); what still doesn't is on the menu online.
 */
export const MAX_MENU_PAGES = 10;
const W = MENU_IMAGE_WIDTH;
const H = MENU_IMAGE_HEIGHT;
const PAD = 64;
const INNER = W - PAD * 2;

const INK = "#1c1917";
const MUTED = "#78716c";
const PAPER = "#f7f3ee";
const LINE = "#ebe3da";
const SOFT = "#fff1e6";
const DEEP = "#7a3a0c";

/** Cover. */
const HERO = 760;
const HIGHLIGHT_PHOTO = 340;
const HIGHLIGHTS = PAD + 60 + 24 + HIGHLIGHT_PHOTO;
const TOC_HEAD = 76;
const TOC_ROW = 66;
/** Item pages. */
const TOP = 150;
const FOOT = 120;
const SECTION_HEAD = 124;
const DESCRIPTION = 44;
const CONTENT = H - TOP - FOOT - 40;

/**
 * How tight the item rows are: the roomiest that fits the menu in
 * `MAX_MENU_PAGES` (large type and the description; then smaller, one-line
 * names without descriptions). `text`: the row's text column, in pixels:
 * Satori cuts a line with "…" only inside a box of fixed width (a flexible
 * one lets the text run past the card). Geist bold averages ~0.54 of its
 * size a character.
 */
type Density = {
  row: number;
  gap: number;
  thumb: number;
  name: number;
  price: number;
  /** Descriptions (the category's and the item's) and names on two lines. */
  roomy: boolean;
  text: number;
  chars: number;
};

const density = (row: number, gap: number, thumb: number, name: number, price: number, roomy: boolean): Density => {
  const text = INNER - 4 - 18 - 28 - thumb - 28;
  return { row, gap, thumb, name, price, roomy, text, chars: Math.floor(text / (name * 0.54)) };
};

const DENSITIES: Density[] = [density(164, 16, 128, 36, 30, true), density(116, 10, 92, 32, 26, false), density(94, 8, 74, 28, 24, false)];

const money = (value: number) =>
  new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(value).replace(/ /g, " ");

const one = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text);

type Category = { name: string; description: string | null; items: PublicMenuItem[] };

type Block =
  | { type: "head"; category: Category; index: number; continued: boolean }
  | { type: "item"; item: PublicMenuItem };

type Page = { kind: "cover" } | { kind: "items"; blocks: Block[] };

const described = (category: Category, continued: boolean, size: Density) => Boolean(category.description && !continued && size.roomy);

const headHeight = (category: Category, continued: boolean, size: Density) =>
  SECTION_HEAD + (described(category, continued, size) ? DESCRIPTION : 0);

/**
 * The cover, then the categories poured into item pages: a heading goes
 * only where at least one item fits under it, and a category that runs on
 * starts the next page with its heading again ("continuação").
 */
function pour(categories: Category[], size: Density): Page[] {
  const pages: Page[] = [{ kind: "cover" }];
  let blocks: Block[] = [];
  let used = 0;
  const flush = () => {
    if (blocks.length) pages.push({ kind: "items", blocks });
    blocks = [];
    used = 0;
  };
  categories.forEach((category, index) => {
    let continued = false;
    let placedHead = false;
    for (const item of category.items) {
      const head = placedHead ? 0 : headHeight(category, continued, size) + (blocks.length ? 28 : 0);
      if (used + head + size.row > CONTENT) {
        flush();
        if (placedHead) continued = true;
        placedHead = false;
      }
      if (!placedHead) {
        used += headHeight(category, continued, size) + (blocks.length ? 28 : 0);
        blocks.push({ type: "head", category, index, continued });
        placedHead = true;
      }
      blocks.push({ type: "item", item });
      used += size.row + size.gap;
    }
  });
  flush();
  return pages;
}

/** The pages at the roomiest density that fits in `MAX_MENU_PAGES`; else the tightest, cut there. */
function layout(categories: Category[]) {
  for (const size of DENSITIES) {
    const pages = pour(categories, size);
    if (pages.length <= MAX_MENU_PAGES) return { pages, size };
  }
  const size = DENSITIES.at(-1)!;
  return { pages: pour(categories, size).slice(0, MAX_MENU_PAGES), size };
}

const PAYS: Record<CheckoutPaymentMethod, string> = { pix: "Pix", card: "cartão", counter: "no balcão" };

/** A single line cut with "…" where it runs out of room. */
const ONE_LINE = {
  display: "block",
  flexShrink: 1,
  minWidth: 0,
  overflow: "hidden",
  whiteSpace: "nowrap",
  textOverflow: "ellipsis",
} as const;

/** Lucide's strokes (ISC), drawn inline: Satori renders plain SVG. */
const ICONS = {
  clock: (
    <>
      <circle cx="12" cy="12" r="10" />
      <polyline points="12 6 12 12 16 14" />
    </>
  ),
  pin: (
    <>
      <path d="M20 10c0 4.993-5.539 10.193-7.399 11.799a1 1 0 0 1-1.202 0C9.539 20.193 4 14.993 4 10a8 8 0 0 1 16 0" />
      <circle cx="12" cy="10" r="3" />
    </>
  ),
  bag: (
    <>
      <path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4Z" />
      <path d="M3 6h18" />
      <path d="M16 10a4 4 0 0 1-8 0" />
    </>
  ),
  card: (
    <>
      <rect x="2" y="5" width="20" height="14" rx="2" />
      <line x1="2" x2="22" y1="10" y2="10" />
    </>
  ),
  flame: (
    <path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.153.433-2.294 1-3a2.5 2.5 0 0 0 2.5 2.5z" />
  ),
  utensils: (
    <>
      <path d="M3 2v7c0 1.1.9 2 2 2h4a2 2 0 0 0 2-2V2" />
      <path d="M7 2v20" />
      <path d="M21 15V2a5 5 0 0 0-5 5v6c0 1.1.9 2 2 2h3Zm0 0v7" />
    </>
  ),
  chat: <path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z" />,
  swipe: (
    <>
      <path d="M5 12h14" />
      <path d="m12 5 7 7-7 7" />
    </>
  ),
};

function Icon({ name, size, color, stroke = 2 }: { name: keyof typeof ICONS; size: number; color: string; stroke?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke={color}
      strokeWidth={stroke}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {ICONS[name]}
    </svg>
  );
}

function Chip({ icon, children }: { icon: keyof typeof ICONS; children: string }) {
  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        height: 60,
        padding: "0 26px 0 20px",
        marginRight: 14,
        marginTop: 14,
        borderRadius: 999,
        background: "rgba(255,255,255,0.14)",
        border: "2px solid rgba(255,255,255,0.28)",
        color: "#ffffff",
        fontSize: 27,
        fontWeight: 700,
      }}
    >
      <Icon name={icon} size={28} color="#ffffff" />
      <div style={{ display: "flex", marginLeft: 12 }}>{children}</div>
    </div>
  );
}

function Tag({ item }: { item: PublicMenuItem }) {
  const promo = (item.promotion ?? item.bundles?.[0])?.label;
  const text = promo ?? (item.popularToday ? "MAIS PEDIDO" : item.isNew ? "NOVO" : null);
  if (!text) return null;
  return (
    <div
      style={{
        display: "flex",
        marginRight: 12,
        padding: "4px 14px",
        borderRadius: 999,
        background: promo ? BRAND : SOFT,
        color: promo ? "#ffffff" : DEEP,
        fontSize: 20,
        fontWeight: 700,
        letterSpacing: 1,
        whiteSpace: "nowrap",
      }}
    >
      {text}
    </div>
  );
}

function ItemRow({ item, photo, size }: { item: PublicMenuItem; photo: string | null; size: Density }) {
  const twoLines = size.roomy && item.name.length > size.chars;
  const promo = item.listPrice !== null;
  const note = size.roomy && !twoLines && item.description;
  const tight = !size.roomy;
  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        width: INNER,
        height: size.row,
        padding: "0 28px 0 18px",
        marginBottom: size.gap,
        borderRadius: tight ? 26 : 34,
        background: "#ffffff",
        border: `2px solid ${LINE}`,
      }}
    >
      <div
        style={{
          display: "flex",
          width: size.thumb,
          height: size.thumb,
          flexShrink: 0,
          borderRadius: tight ? 20 : 26,
          overflow: "hidden",
          alignItems: "center",
          justifyContent: "center",
          background: SOFT,
        }}
      >
        {photo ? (
          // eslint-disable-next-line @next/next/no-img-element -- ImageResponse renders plain <img>
          <img src={photo} alt="" width={size.thumb} height={size.thumb} style={{ width: size.thumb, height: size.thumb, objectFit: "cover" }} />
        ) : (
          <Icon name="utensils" size={Math.round(size.thumb * 0.36)} color={BRAND} stroke={1.6} />
        )}
      </div>
      <div style={{ display: "flex", flexDirection: "column", width: size.text, marginLeft: 28, overflow: "hidden" }}>
        <div
          style={{
            display: "flex",
            width: size.text,
            fontSize: size.name,
            fontWeight: 700,
            lineHeight: `${size.name + 6}px`,
            color: INK,
            letterSpacing: -0.5,
          }}
        >
          {one(item.name, twoLines ? size.chars * 2 - 3 : size.chars)}
        </div>
        {note && (
          <div style={{ ...ONE_LINE, width: size.text, fontSize: 26, lineHeight: "34px", color: MUTED, marginTop: 4 }}>
            {item.description}
          </div>
        )}
        <div style={{ display: "flex", alignItems: "center", marginTop: tight ? 8 : 12 }}>
          <Tag item={item} />
          <div
            style={{
              display: "flex",
              height: Math.round(size.price * 1.5),
              alignItems: "center",
              padding: tight ? "0 16px" : "0 20px",
              borderRadius: 999,
              background: promo ? BRAND : INK,
              color: "#ffffff",
              fontSize: size.price,
              fontWeight: 700,
              whiteSpace: "nowrap",
            }}
          >
            {money(item.price)}
          </div>
          {promo && (
            <div style={{ display: "flex", marginLeft: 12, fontSize: 24, color: MUTED, textDecoration: "line-through" }}>
              {money(item.listPrice!)}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function SectionHead({
  category,
  index,
  continued,
  first,
  size,
}: {
  category: Category;
  index: number;
  continued: boolean;
  first: boolean;
  size: Density;
}) {
  const from = Math.min(...category.items.map((item) => item.price));
  const count = category.items.length;
  return (
    <div style={{ display: "flex", flexDirection: "column", marginTop: first ? 0 : 28 }}>
      <div style={{ display: "flex", alignItems: "center", height: SECTION_HEAD }}>
        <div
          style={{
            display: "flex",
            width: 76,
            height: 76,
            flexShrink: 0,
            borderRadius: 24,
            background: BRAND,
            color: "#ffffff",
            alignItems: "center",
            justifyContent: "center",
            fontSize: 30,
            fontWeight: 700,
            marginRight: 24,
          }}
        >
          {String(index + 1).padStart(2, "0")}
        </div>
        <div style={{ display: "flex", flexDirection: "column", width: INNER - 100, overflow: "hidden" }}>
          <div style={{ display: "flex", fontSize: 46, fontWeight: 700, color: INK, letterSpacing: -1 }}>
            {one(category.name, continued ? 26 : 34)}
            {continued && <span style={{ color: MUTED, fontWeight: 400, marginLeft: 12 }}>(continuação)</span>}
          </div>
          <div style={{ display: "flex", fontSize: 26, color: MUTED, marginTop: 2 }}>
            {`${count} ${count === 1 ? "opção" : "opções"} · a partir de ${money(from)}`}
          </div>
        </div>
      </div>
      {described(category, continued, size) && (
        <div style={{ ...ONE_LINE, width: INNER, height: DESCRIPTION, fontSize: 26, lineHeight: "34px", color: MUTED }}>
          {category.description}
        </div>
      )}
    </div>
  );
}

/** Every page's foot: how to order, the menu online and where this page is. */
function Foot({ link, page, total }: { link: string; page: number; total: number }) {
  return (
    <div
      style={{
        position: "absolute",
        left: 0,
        bottom: 0,
        width: W,
        height: FOOT,
        display: "flex",
        alignItems: "center",
        padding: `0 ${PAD}px`,
        background: INK,
      }}
    >
      <div style={{ display: "flex", width: 64, height: 64, borderRadius: 999, background: "#25d366", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
        <Icon name="chat" size={32} color="#ffffff" />
      </div>
      <div style={{ display: "flex", flexDirection: "column", marginLeft: 22, width: INNER - 64 - 22 - 170, overflow: "hidden" }}>
        <div style={{ display: "flex", fontSize: 30, fontWeight: 700, color: "#ffffff" }}>Peça respondendo esta conversa</div>
        <div style={{ ...ONE_LINE, width: INNER - 64 - 22 - 170, fontSize: 22, color: "#ffd2ad", marginTop: 2 }}>
          {`ou no cardápio online: ${link}`}
        </div>
      </div>
      {total > 1 && (
        <div style={{ display: "flex", alignItems: "center", marginLeft: 20, padding: "8px 18px", borderRadius: 999, background: "rgba(255,255,255,0.12)", color: "#ffffff", fontSize: 26, fontWeight: 700 }}>
          {`${page}/${total}`}
          {page < total && (
            <div style={{ display: "flex", marginLeft: 8 }}>
              <Icon name="swipe" size={24} color="#ffffff" stroke={2.4} />
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** Up to three items with a photo: today's best sellers first, then promotions and new ones. */
function highlightsOf(categories: Category[]) {
  const items = categories.flatMap((category) => category.items).filter((item) => item.photoUrl);
  const score = (item: PublicMenuItem) => (item.popularToday ? 4 : 0) + (item.promotion || item.bundles?.length ? 2 : 0) + (item.isNew ? 1 : 0);
  return [...items].sort((a, b) => score(b) - score(a)).slice(0, 3);
}

function Highlight({ item, photo, width }: { item: PublicMenuItem; photo: string | null; width: number }) {
  const badge = (item.promotion ?? item.bundles?.[0])?.label ?? (item.popularToday ? "MAIS PEDIDO" : item.isNew ? "NOVO" : null);
  const promo = item.listPrice !== null;
  return (
    <div style={{ display: "flex", position: "relative", width, height: HIGHLIGHT_PHOTO, borderRadius: 36, overflow: "hidden", background: SOFT }}>
      {photo && (
        // eslint-disable-next-line @next/next/no-img-element -- ImageResponse renders plain <img>
        <img src={photo} alt="" width={width} height={HIGHLIGHT_PHOTO} style={{ width: "100%", height: "100%", objectFit: "cover" }} />
      )}
      <div
        style={{
          position: "absolute",
          left: 0,
          bottom: 0,
          width: "100%",
          height: "66%",
          display: "flex",
          backgroundImage: "linear-gradient(180deg, rgba(28,25,23,0) 0%, rgba(28,25,23,0.88) 100%)",
        }}
      />
      {badge && (
        <div
          style={{
            position: "absolute",
            top: 18,
            left: 18,
            display: "flex",
            padding: "6px 14px",
            borderRadius: 999,
            background: item.promotion ? BRAND : "#ffffff",
            color: item.promotion ? "#ffffff" : DEEP,
            fontSize: 18,
            fontWeight: 700,
            letterSpacing: 0.8,
          }}
        >
          {badge}
        </div>
      )}
      <div style={{ position: "absolute", left: 20, bottom: 20, width: width - 40, display: "flex", flexDirection: "column" }}>
        <div style={{ display: "flex", width: width - 40, fontSize: 30, fontWeight: 700, lineHeight: "36px", color: "#ffffff" }}>
          {one(item.name, Math.floor((width - 40) / 16) * 2 - 2)}
        </div>
        <div style={{ display: "flex", marginTop: 10 }}>
          <div
            style={{
              display: "flex",
              padding: "5px 16px",
              borderRadius: 999,
              background: promo ? BRAND : "#ffffff",
              color: promo ? "#ffffff" : INK,
              fontSize: 26,
              fontWeight: 700,
            }}
          >
            {money(item.price)}
          </div>
        </div>
      </div>
    </div>
  );
}

function Cover({
  menu,
  categories,
  banner,
  logo,
  picks,
  photos,
}: {
  menu: PublicMenu;
  categories: Category[];
  banner: string | null;
  logo: string | null;
  picks: PublicMenuItem[];
  photos: (string | null)[];
}) {
  const { store } = menu;
  const pays = store.paymentMethods.map((method) => PAYS[method]);
  const showHighlights = picks.length >= 2;
  const width = Math.floor((INNER - 20 * (picks.length - 1)) / Math.max(picks.length, 1));
  const tocRoom = H - FOOT - HERO - (showHighlights ? HIGHLIGHTS : 0) - PAD - TOC_HEAD - 24;
  const fits = Math.max(1, Math.floor(tocRoom / TOC_ROW));
  const shown = categories.length > fits ? categories.slice(0, fits - 1) : categories;
  const more = categories.length - shown.length;
  return (
    <div style={{ display: "flex", flexDirection: "column", width: W, height: H - FOOT }}>
      <div style={{ display: "flex", position: "relative", width: W, height: HERO, background: BRAND, overflow: "hidden" }}>
        {banner && (
          // eslint-disable-next-line @next/next/no-img-element -- ImageResponse renders plain <img>
          <img src={banner} alt="" width={W} height={HERO} style={{ position: "absolute", top: 0, left: 0, width: "100%", height: "100%", objectFit: "cover" }} />
        )}
        <div
          style={{
            position: "absolute",
            top: 0,
            left: 0,
            width: "100%",
            height: "100%",
            display: "flex",
            backgroundImage: banner
              ? "linear-gradient(180deg, rgba(28,25,23,0.3) 0%, rgba(28,25,23,0.55) 40%, rgba(28,25,23,0.95) 100%)"
              : `linear-gradient(150deg, ${DEEP} 0%, ${BRAND} 60%, #e08a3c 100%)`,
          }}
        />
        {!banner && (
          <div style={{ position: "absolute", top: -160, right: -120, width: 540, height: 540, borderRadius: 999, display: "flex", background: "rgba(255,255,255,0.08)" }} />
        )}
        <div style={{ position: "absolute", top: PAD, left: PAD, right: PAD, display: "flex", alignItems: "flex-start", justifyContent: "space-between" }}>
          {logo ? (
            <div style={{ display: "flex", width: 150, height: 150, borderRadius: 40, background: "#ffffff", alignItems: "center", justifyContent: "center", boxShadow: "0 16px 40px rgba(0,0,0,0.28)" }}>
              {/* eslint-disable-next-line @next/next/no-img-element -- ImageResponse renders plain <img> */}
              <img src={logo} alt="" width={120} height={120} style={{ objectFit: "contain" }} />
            </div>
          ) : (
            <div style={{ display: "flex" }} />
          )}
          <div
            style={{
              display: "flex",
              padding: "12px 24px",
              borderRadius: 999,
              background: "rgba(255,255,255,0.16)",
              border: "2px solid rgba(255,255,255,0.35)",
              color: "#ffffff",
              fontSize: 22,
              fontWeight: 700,
              letterSpacing: 5,
            }}
          >
            CARDÁPIO
          </div>
        </div>
        <div style={{ position: "absolute", left: PAD, right: PAD, bottom: PAD, display: "flex", flexDirection: "column" }}>
          <div style={{ display: "flex", fontSize: 104, fontWeight: 700, lineHeight: 1, letterSpacing: -3, color: "#ffffff" }}>
            {one(store.name, 16)}
          </div>
          {store.address && (
            <div style={{ display: "flex", alignItems: "center", marginTop: 20 }}>
              <Icon name="pin" size={30} color="#e7e5e4" />
              <div style={{ ...ONE_LINE, width: INNER - 42, fontSize: 28, marginLeft: 12, color: "#e7e5e4" }}>{store.address}</div>
            </div>
          )}
          <div style={{ display: "flex", flexWrap: "wrap", marginTop: 14 }}>
            <Chip icon="bag">Retirada no balcão</Chip>
            <Chip icon="clock">{`Pronto em ~${store.pickupEtaMinutes} min`}</Chip>
            {pays.length > 0 && <Chip icon="card">{one(pays.join(" · "), 30)}</Chip>}
          </div>
        </div>
      </div>

      {showHighlights && (
        <div style={{ display: "flex", flexDirection: "column", height: HIGHLIGHTS, padding: `${PAD}px ${PAD}px 0` }}>
          <div style={{ display: "flex", alignItems: "center", height: 60, marginBottom: 24 }}>
            <div style={{ display: "flex", width: 60, height: 60, borderRadius: 999, background: SOFT, alignItems: "center", justifyContent: "center", marginRight: 18 }}>
              <Icon name="flame" size={32} color={BRAND} />
            </div>
            <div style={{ display: "flex", fontSize: 42, fontWeight: 700, color: INK, letterSpacing: -1 }}>
              {picks.some((item) => item.popularToday) ? "Mais pedidos hoje" : "Destaques da casa"}
            </div>
          </div>
          <div style={{ display: "flex" }}>
            {picks.map((item, index) => (
              <div key={item.id} style={{ display: "flex", marginLeft: index ? 20 : 0 }}>
                <Highlight item={item} photo={photos[index] ?? null} width={width} />
              </div>
            ))}
          </div>
        </div>
      )}

      <div style={{ display: "flex", flexDirection: "column", padding: `${PAD}px ${PAD}px 0` }}>
        <div style={{ display: "flex", alignItems: "center", height: TOC_HEAD, fontSize: 42, fontWeight: 700, color: INK, letterSpacing: -1 }}>
          No cardápio
        </div>
        {shown.map((category, index) => (
          <div key={`${category.name}-${index}`} style={{ display: "flex", alignItems: "center", height: TOC_ROW, borderTop: index ? `2px solid ${LINE}` : "none" }}>
            <div style={{ display: "flex", width: 64, fontSize: 28, fontWeight: 700, color: BRAND }}>{String(index + 1).padStart(2, "0")}</div>
            <div style={{ ...ONE_LINE, width: INNER - 64 - 360, fontSize: 32, fontWeight: 700, color: INK }}>{category.name}</div>
            <div style={{ display: "flex", width: 360, justifyContent: "flex-end", fontSize: 26, color: MUTED }}>
              {`${category.items.length} · a partir de ${money(Math.min(...category.items.map((item) => item.price)))}`}
            </div>
          </div>
        ))}
        {more > 0 && (
          <div style={{ display: "flex", alignItems: "center", height: TOC_ROW, borderTop: `2px solid ${LINE}`, fontSize: 28, color: MUTED }}>
            {`e mais ${more} ${more === 1 ? "categoria" : "categorias"}`}
          </div>
        )}
      </div>
    </div>
  );
}

function ItemsPage({
  menu,
  blocks,
  size,
  logo,
  photos,
  page,
  total,
}: {
  menu: PublicMenu;
  blocks: Block[];
  size: Density;
  logo: string | null;
  photos: Map<string, string | null>;
  page: number;
  total: number;
}) {
  return (
    <div style={{ display: "flex", flexDirection: "column", width: W, height: H - FOOT }}>
      <div style={{ display: "flex", alignItems: "center", height: TOP, padding: `0 ${PAD}px`, borderBottom: `2px solid ${LINE}`, background: "#ffffff" }}>
        {logo && (
          <div style={{ display: "flex", width: 84, height: 84, borderRadius: 24, border: `2px solid ${LINE}`, alignItems: "center", justifyContent: "center", marginRight: 22, flexShrink: 0 }}>
            {/* eslint-disable-next-line @next/next/no-img-element -- ImageResponse renders plain <img> */}
            <img src={logo} alt="" width={64} height={64} style={{ objectFit: "contain" }} />
          </div>
        )}
        <div style={{ display: "flex", flexDirection: "column", width: INNER - 106, overflow: "hidden" }}>
          <div style={{ ...ONE_LINE, width: INNER - 106, fontSize: 40, fontWeight: 700, color: INK, letterSpacing: -1 }}>
            {menu.store.name}
          </div>
          <div style={{ display: "flex", fontSize: 24, color: MUTED, marginTop: 2 }}>{`Cardápio · página ${page} de ${total}`}</div>
        </div>
      </div>
      <div style={{ display: "flex", flexDirection: "column", padding: `40px ${PAD}px 0` }}>
        {blocks.map((block, index) =>
          block.type === "head" ? (
            <SectionHead
              key={`head-${block.category.name}-${index}`}
              category={block.category}
              index={block.index}
              continued={block.continued}
              first={index === 0}
              size={size}
            />
          ) : (
            <ItemRow key={block.item.id} item={block.item} photo={photos.get(block.item.id) ?? null} size={size} />
          )
        )}
      </div>
    </div>
  );
}

const available = (menu: PublicMenu): Category[] =>
  menu.categories
    .map((category) => ({
      name: category.name,
      description: category.description,
      items: category.items.filter((item) => item.isAvailable),
    }))
    .filter((category) => category.items.length > 0);

/** How many pages the menu has now (the API asks the first one and reads it from its header). */
export const menuPageCount = (menu: PublicMenu) => layout(available(menu)).pages.length;

/** One page of the menu (1-based); null past the last one. */
export async function storeMenuImage(menu: PublicMenu, menuUrl: string, page = 1) {
  const categories = available(menu);
  const { pages, size } = layout(categories);
  const current = pages[page - 1];
  if (!current) return null;
  const { store } = menu;
  const link = menuUrl.replace(/^https?:\/\//, "").replace(/\/$/, "");

  const picks = current.kind === "cover" ? highlightsOf(categories) : [];
  const pickWidth = Math.floor((INNER - 20 * (picks.length - 1)) / Math.max(picks.length, 1));
  const items = current.kind === "items" ? current.blocks.flatMap((block) => (block.type === "item" && block.item.photoUrl ? [block.item] : [])) : [];

  const [banner, logo, fontData, highlightPhotos, thumbs] = await Promise.all([
    current.kind === "cover" ? dataUrl(store.bannerUrl, W, HERO, "cover") : Promise.resolve(null),
    dataUrl(store.photoUrl, 240, 240, "contain"),
    fonts(),
    picks.length >= 2 ? Promise.all(picks.map((item) => dataUrl(item.photoUrl, pickWidth, HIGHLIGHT_PHOTO, "cover"))) : Promise.resolve([]),
    Promise.all(items.map(async (item) => [item.id, await dataUrl(item.photoUrl, size.thumb, size.thumb, "cover")] as const)),
  ]);

  return new ImageResponse(
    (
      <div style={{ display: "flex", position: "relative", flexDirection: "column", width: W, height: H, background: PAPER, fontFamily: "Geist" }}>
        {current.kind === "cover" ? (
          <Cover menu={menu} categories={categories} banner={banner} logo={logo} picks={picks} photos={highlightPhotos} />
        ) : (
          <ItemsPage menu={menu} blocks={current.blocks} size={size} logo={logo} photos={new Map(thumbs)} page={page} total={pages.length} />
        )}
        <Foot link={link} page={page} total={pages.length} />
      </div>
    ),
    {
      width: W,
      height: H,
      fonts: await fontData,
      headers: { "cache-control": "public, max-age=300", "x-menu-pages": String(pages.length) },
    }
  );
}
