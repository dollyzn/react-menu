import "server-only";
import { ImageResponse } from "next/og";
import type { PublicMenu, PublicMenuItem } from "@react-menu/contracts";
import { BRAND, dataUrl, fonts } from "./store-og-image";

/**
 * The menu as one picture (ADR 0030): what the WhatsApp attendant sends
 * when a customer asks for the menu. Rendered from the public menu of now
 * (prices, promotions, sold-out items left out), in the panel's look, for
 * any store: its banner and logo on top, today's highlights with photos,
 * the categories in two columns. Satori lays it out: flex only, every box
 * with more than one child says `display: flex`, no `inset`.
 */

export const MENU_IMAGE_WIDTH = 1080;
const PAD = 48;
const GAP = 28;
const COLUMN = (MENU_IMAGE_WIDTH - PAD * 2 - GAP) / 2;

const INK = "#1c1917";
const MUTED = "#78716c";
const CREAM = "#fbf6f0";
const LINE = "#efe3d6";
const PEACH = "#ffd2ad";
const DEEP = "#7a3a0c";

const money = (value: number) =>
  new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(value).replace(/ /g, " ");

const one = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text);

type Category = { name: string; description: string | null; items: PublicMenuItem[] };

/** Heights used to size the picture (Satori needs it up front) and balance the columns. */
const HEADER = 330;
const HIGHLIGHTS = 360;
const FOOTER = 150;
/** A category this long gets the whole width, its items in two columns. */
const WIDE_FROM = 12;
/** Room for an item's text inside a card's column (card padding and border out). */
const TEXT_WIDTH = COLUMN - 52;
const NAME_LINE = 29;
/** Geist bold at 23px averages ~12.4px a character; the price and its leader take the rest. */
const nameWidth = (item: PublicMenuItem) => TEXT_WIDTH - 130 - (item.listPrice !== null ? 90 : 0);
const nameLines = (item: PublicMenuItem) => Math.min(2, Math.ceil((item.name.length * 12.4) / nameWidth(item)));
const itemHeight = (item: PublicMenuItem) =>
  10 + nameLines(item) * NAME_LINE + (item.description || item.popularToday ? 24 : 0);
const itemsHeight = (items: PublicMenuItem[]) => items.reduce((sum, item) => sum + itemHeight(item), 0);
const cardChrome = (category: Category) => 44 + 38 + (category.description ? 26 : 0) + GAP;
const categoryHeight = (category: Category) => cardChrome(category) + itemsHeight(category.items);

/** Categories into two columns, each to the shorter one: no column runs far past the other. */
function balance(categories: Category[]) {
  const columns: { categories: Category[]; height: number }[] = [
    { categories: [], height: 0 },
    { categories: [], height: 0 },
  ];
  for (const category of categories) {
    const target = columns[0].height <= columns[1].height ? columns[0] : columns[1];
    target.categories.push(category);
    target.height += categoryHeight(category);
  }
  return columns;
}

/** A wide category's items in two columns, in order, split where the halves are closest. */
function halves(items: PublicMenuItem[]) {
  let best = 0;
  let bestGap = Infinity;
  for (let cut = 1; cut < items.length; cut++) {
    const gap = Math.abs(itemsHeight(items.slice(0, cut)) - itemsHeight(items.slice(cut)));
    if (gap < bestGap) [best, bestGap] = [cut, gap];
  }
  const parts = [items.slice(0, best), items.slice(best)];
  return { parts, height: Math.max(...parts.map(itemsHeight)) };
}

/** A single line cut with "…" where it runs out of room. */
const ONE_LINE = {
  display: "block",
  flexShrink: 1,
  minWidth: 0,
  overflow: "hidden",
  whiteSpace: "nowrap",
  textOverflow: "ellipsis",
} as const;

function ItemRow({ item }: { item: PublicMenuItem }) {
  const lines = nameLines(item);
  return (
    <div style={{ display: "flex", flexDirection: "column", marginTop: 10 }}>
      <div style={{ display: "flex", alignItems: "flex-end", width: "100%" }}>
        <div
          style={{
            display: "flex",
            fontSize: 23,
            fontWeight: 700,
            lineHeight: `${NAME_LINE}px`,
            color: INK,
            maxWidth: nameWidth(item),
          }}
        >
          {one(item.name, lines > 1 ? Math.floor((nameWidth(item) / 12.4) * 2) - 2 : 60)}
        </div>
        <div style={{ display: "flex", flexGrow: 1, minWidth: 16, borderBottom: `2px dashed ${LINE}`, margin: "0 10px 7px" }} />
        {item.listPrice !== null && (
          <div style={{ display: "flex", flexShrink: 0, whiteSpace: "nowrap", fontSize: 18, color: MUTED, textDecoration: "line-through", marginRight: 8, marginBottom: 2 }}>
            {money(item.listPrice)}
          </div>
        )}
        <div style={{ display: "flex", flexShrink: 0, whiteSpace: "nowrap", fontSize: 23, fontWeight: 700, lineHeight: `${NAME_LINE}px`, color: item.listPrice !== null ? BRAND : INK }}>
          {money(item.price)}
        </div>
      </div>
      {(item.description || item.popularToday) && (
        <div style={{ display: "flex", alignItems: "center", height: 24 }}>
          {item.popularToday && (
            <div
              style={{
                display: "flex",
                marginRight: 8,
                padding: "1px 8px",
                borderRadius: 999,
                background: "#fff1e6",
                color: BRAND,
                fontSize: 13,
                fontWeight: 700,
                letterSpacing: 0.5,
              }}
            >
              MAIS PEDIDO
            </div>
          )}
          {item.description && (
            <div style={{ ...ONE_LINE, fontSize: 17, color: MUTED }}>{item.description}</div>
          )}
        </div>
      )}
    </div>
  );
}

function CategoryCard({ category, wide = false }: { category: Category; wide?: boolean }) {
  const columns = wide ? halves(category.items).parts : [category.items];
  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        padding: "20px 24px",
        marginBottom: GAP,
        background: "#ffffff",
        borderRadius: 28,
        border: `2px solid ${LINE}`,
      }}
    >
      <div style={{ display: "flex", alignItems: "center", height: 38 }}>
        <div style={{ display: "flex", width: 10, height: 30, borderRadius: 6, background: BRAND, marginRight: 12 }} />
        <div style={{ display: "flex", fontSize: 28, fontWeight: 700, color: DEEP, letterSpacing: 1, textTransform: "uppercase" }}>
          {one(category.name, wide ? 50 : 26)}
        </div>
      </div>
      {category.description && (
        <div style={{ ...ONE_LINE, fontSize: 17, color: MUTED, height: 26, paddingTop: 4 }}>{category.description}</div>
      )}
      <div style={{ display: "flex" }}>
        {columns.map((items, index) => (
          <div
            key={index}
            style={{ display: "flex", flexDirection: "column", width: TEXT_WIDTH, marginLeft: index ? GAP + 52 - 4 : 0 }}
          >
            {items.map((item) => (
              <ItemRow key={item.id} item={item} />
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

/** Up to four items with a photo: today's best sellers first, then promotions and new ones. */
function highlightsOf(categories: Category[]) {
  const items = categories.flatMap((category) => category.items).filter((item) => item.photoUrl);
  const score = (item: PublicMenuItem) => (item.popularToday ? 4 : 0) + (item.promotion ? 2 : 0) + (item.isNew ? 1 : 0);
  return [...items].sort((a, b) => score(b) - score(a)).slice(0, 4);
}

export async function storeMenuImage(menu: PublicMenu, menuUrl: string) {
  const { store } = menu;
  const categories: Category[] = menu.categories
    .map((category) => ({
      name: category.name,
      description: category.description,
      items: category.items.filter((item) => item.isAvailable),
    }))
    .filter((category) => category.items.length > 0);
  const wide = categories.filter((category) => category.items.length >= WIDE_FROM);
  const columns = balance(categories.filter((category) => category.items.length < WIDE_FROM));
  const wideHeight = wide.reduce((sum, category) => sum + cardChrome(category) + halves(category.items).height, 0);
  const picks = highlightsOf(categories);
  const showHighlights = picks.length >= 2;
  const photoSize = Math.floor((MENU_IMAGE_WIDTH - PAD * 2 - GAP * (picks.length - 1)) / Math.max(picks.length, 1));

  const [banner, logo, fontData, ...photos] = await Promise.all([
    dataUrl(store.bannerUrl, MENU_IMAGE_WIDTH, HEADER, "cover"),
    dataUrl(store.photoUrl, 200, 200, "contain"),
    fonts(),
    ...(showHighlights ? picks.map((item) => dataUrl(item.photoUrl, photoSize * 2, 360, "cover")) : []),
  ]);

  const bodyHeight = Math.max(Math.max(columns[0].height, columns[1].height) + wideHeight, 120);
  const height = HEADER + (showHighlights ? HIGHLIGHTS : 0) + PAD + bodyHeight + FOOTER;
  const link = menuUrl.replace(/^https?:\/\//, "").replace(/\/$/, "");

  return new ImageResponse(
    (
      <div style={{ display: "flex", flexDirection: "column", width: "100%", height: "100%", background: CREAM, fontFamily: "Geist" }}>
        {/* Header: the banner under the brand's color, the logo and the name. */}
        <div style={{ display: "flex", position: "relative", width: "100%", height: HEADER, background: BRAND, overflow: "hidden" }}>
          {banner && (
            // eslint-disable-next-line @next/next/no-img-element -- ImageResponse renders plain <img>
            <img src={banner} alt="" width={MENU_IMAGE_WIDTH} height={HEADER} style={{ position: "absolute", top: 0, left: 0, width: "100%", height: "100%", objectFit: "cover" }} />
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
                ? "linear-gradient(115deg, rgba(122,58,12,0.96) 0%, rgba(196,96,20,0.88) 55%, rgba(196,96,20,0.55) 100%)"
                : "linear-gradient(115deg, #7a3a0c 0%, #c46014 60%, #e08a3c 100%)",
            }}
          />
          <div style={{ position: "absolute", top: -120, right: -80, width: 420, height: 420, borderRadius: 999, display: "flex", background: "rgba(255,210,173,0.16)" }} />
          <div style={{ position: "absolute", bottom: -160, right: 220, width: 300, height: 300, borderRadius: 999, display: "flex", background: "rgba(255,210,173,0.10)" }} />
          <div style={{ position: "absolute", left: PAD, right: PAD, top: 0, bottom: 0, display: "flex", alignItems: "center" }}>
            {logo && (
              <div style={{ display: "flex", width: 170, height: 170, borderRadius: 40, background: "#ffffff", alignItems: "center", justifyContent: "center", marginRight: 36, flexShrink: 0, boxShadow: "0 18px 40px rgba(0,0,0,0.25)" }}>
                {/* eslint-disable-next-line @next/next/no-img-element -- ImageResponse renders plain <img> */}
                <img src={logo} alt="" width={136} height={136} style={{ objectFit: "contain" }} />
              </div>
            )}
            <div style={{ display: "flex", flexDirection: "column", color: "#ffffff", maxWidth: logo ? 780 : 980 }}>
              <div style={{ display: "flex", fontSize: 24, fontWeight: 700, color: PEACH, letterSpacing: 6, textTransform: "uppercase" }}>
                Cardápio
              </div>
              <div style={{ display: "flex", fontSize: 76, fontWeight: 700, lineHeight: 1.02, letterSpacing: -2, marginTop: 6 }}>
                {one(store.name, 22)}
              </div>
              <div style={{ display: "flex", fontSize: 24, marginTop: 14, color: "#fdebdc" }}>
                {store.address ? one(`Retirada no balcão · ${store.address}`, 64) : "Peça pelo celular e retire no balcão"}
              </div>
            </div>
          </div>
        </div>

        {showHighlights && (
          <div style={{ display: "flex", flexDirection: "column", padding: `${PAD - 8}px ${PAD}px 0`, height: HIGHLIGHTS }}>
            <div style={{ display: "flex", alignItems: "center", marginBottom: 18 }}>
              <div style={{ display: "flex", fontSize: 30, fontWeight: 700, color: INK }}>Destaques de hoje</div>
              <div style={{ display: "flex", flexGrow: 1, height: 2, background: LINE, marginLeft: 18 }} />
            </div>
            <div style={{ display: "flex" }}>
              {picks.map((item, index) => (
                <div key={item.id} style={{ display: "flex", flexDirection: "column", width: photoSize, marginRight: index < picks.length - 1 ? GAP : 0 }}>
                  <div style={{ display: "flex", position: "relative", width: photoSize, height: 190, borderRadius: 26, overflow: "hidden", background: LINE }}>
                    {photos[index] && (
                      // eslint-disable-next-line @next/next/no-img-element -- ImageResponse renders plain <img>
                      <img src={photos[index]!} alt="" width={photoSize} height={190} style={{ width: "100%", height: "100%", objectFit: "cover" }} />
                    )}
                    {item.promotion && (
                      <div style={{ position: "absolute", top: 12, left: 12, display: "flex", padding: "4px 12px", borderRadius: 999, background: BRAND, color: "#ffffff", fontSize: 18, fontWeight: 700 }}>
                        {item.promotion.label}
                      </div>
                    )}
                  </div>
                  <div style={{ display: "flex", fontSize: 22, fontWeight: 700, color: INK, marginTop: 12 }}>{one(item.name, picks.length > 3 ? 18 : 24)}</div>
                  <div style={{ display: "flex", fontSize: 22, fontWeight: 700, color: BRAND, marginTop: 2 }}>{money(item.price)}</div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* The categories: two balanced columns, then the long ones across the whole width. */}
        <div style={{ display: "flex", flexDirection: "column", padding: `${PAD}px ${PAD}px 0`, height: PAD + bodyHeight }}>
          <div style={{ display: "flex" }}>
            {columns.map((column, index) => (
              <div key={index} style={{ display: "flex", flexDirection: "column", width: COLUMN, marginRight: index === 0 ? GAP : 0 }}>
                {column.categories.map((category) => (
                  <CategoryCard key={category.name} category={category} />
                ))}
              </div>
            ))}
          </div>
          {wide.map((category) => (
            <CategoryCard key={category.name} category={category} wide />
          ))}
        </div>

        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", height: FOOTER, padding: `0 ${PAD}px`, background: INK, color: "#ffffff", marginTop: "auto" }}>
          <div style={{ display: "flex", flexDirection: "column" }}>
            <div style={{ display: "flex", fontSize: 30, fontWeight: 700 }}>Peça por aqui pelo WhatsApp</div>
            <div style={{ display: "flex", fontSize: 21, color: "#d6d3d1", marginTop: 6 }}>ou no cardápio online: {one(link, 48)}</div>
          </div>
          <div style={{ display: "flex", padding: "12px 22px", borderRadius: 999, background: BRAND, fontSize: 20, fontWeight: 700 }}>Preços de agora</div>
        </div>
      </div>
    ),
    {
      width: MENU_IMAGE_WIDTH,
      height,
      fonts: await fontData,
      headers: { "cache-control": "public, max-age=300" },
    }
  );
}
