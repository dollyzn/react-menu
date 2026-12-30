import { Ban, Check, CheckCheck, CircleAlert, Clock, Download, ExternalLink, FileText, ImageOff, List, Mic, Reply, MousePointerClick, RotateCw, Smartphone, TriangleAlert } from "lucide-react";
import type { WhatsAppConversationMessage } from "@react-menu/contracts";
import { plainWhatsApp, WhatsAppText } from "@/components/app/whatsapp/whatsapp-text";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Spinner } from "@/components/ui/spinner";
import { AudioPlayer } from "./audio-player";
import { ChatImage } from "./chat-image";
import { timeOf } from "./chat-time";
import type { ViewedImage } from "./image-viewer";
import { mediaUrl } from "./media-url";

/** WhatsApp's ticks on our messages: sending, sent, delivered, read (blue), failed. */
function Ticks({ status }: { status: WhatsAppConversationMessage["status"] }) {
  if (!status) return null;
  if (status === "queued") return <Clock className="size-3.5" aria-label="Enviando" />;
  if (status === "failed" || status === "skipped") {
    return <TriangleAlert className="size-3.5 text-destructive" aria-label="Não enviada" />;
  }
  if (status === "sent") return <Check className="size-3.5" aria-label="Enviada" />;
  return (
    <CheckCheck
      className={cn("size-3.5", status === "read" && "text-sky-500")}
      aria-label={status === "read" ? "Lida" : "Entregue"}
    />
  );
}

const WHO = { customer: "Cliente", bot: "Atendimento automático", staff: "Equipe" } as const;

const MISSING = {
  audio: {
    too_large: "Áudio longo demais para guardar",
    failed: "Não consegui baixar o áudio",
    expired: "Áudio de mais de 30 dias: não fica mais guardado",
    waiting: "Baixando o áudio…",
  },
  image: {
    too_large: "Foto grande demais para guardar",
    failed: "Não consegui baixar a foto",
    expired: "Foto de mais de 30 dias: não fica mais guardada",
    waiting: "Baixando a foto…",
  },
  document: {
    too_large: "Arquivo grande demais para guardar",
    failed: "Não consegui guardar o arquivo",
    expired: "Arquivo de mais de 30 dias: não fica mais guardado",
    waiting: "Guardando o arquivo…",
  },
} as const;

/** "PDF", "DOCX": the kind of a file by its name. */
const extensionOf = (name: string | null) => name?.split(".").pop()?.toUpperCase().slice(0, 5) ?? "ARQUIVO";

/** A document sent from the panel, like WhatsApp's: its icon, name and kind; a click downloads it. */
function DocumentCard({ name, href, ours }: { name: string | null; href: string | null; ours: boolean }) {
  const body = (
    <>
      <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-[#f15c6d] text-white">
        <FileText className="size-5" aria-hidden />
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate font-medium">{name ?? "Arquivo"}</span>
        <span className="text-xs text-black/50 dark:text-white/60">{extensionOf(name)}</span>
      </span>
      {href && <Download className="size-4 shrink-0 text-black/45 dark:text-white/60" aria-hidden />}
    </>
  );
  const box = cn(
    "m-1 mb-0 flex items-center gap-3 rounded-lg p-2.5 text-left",
    ours ? "bg-black/5 dark:bg-black/15" : "bg-black/5 dark:bg-white/5"
  );
  return href ? (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={`Baixar ${name ?? "arquivo"}`}
      className={cn(box, "transition-colors hover:bg-black/10 focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none dark:hover:bg-white/10")}
    >
      {body}
    </a>
  ) : (
    <div className={box}>{body}</div>
  );
}

/** Where a message is in the thread: a quote's click goes there. */
export const messageAnchor = (id: string) => `mensagem-${id}`;

/** Brings a quoted message into view and flashes it, like WhatsApp. */
function goTo(id: string) {
  // An album's other pages are marks inside its row.
  const element = document.getElementById(messageAnchor(id))?.closest("[data-message]");
  if (!element) return;
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  element.scrollIntoView({ block: "center", behavior: reduce ? "auto" : "smooth" });
  element.animate([{ backgroundColor: "rgb(0 168 132 / 0.28)" }, { backgroundColor: "transparent" }], {
    duration: 1600,
    easing: "ease-out",
  });
}

/** The message a reply answers, on top of its bubble: who and a piece of it; a click goes there. */
function Quote({ quote, ours }: { quote: NonNullable<WhatsAppConversationMessage["replyTo"]>; ours: boolean }) {
  const who =
    quote.from === "customer"
      ? (quote.author ?? "Cliente")
      : quote.from === "bot"
        ? "Atendimento automático"
        : quote.from === "staff"
          ? (quote.author ?? "Equipe")
          : "Mensagem anterior";
  const body = (
    <>
      <span
        className={cn(
          "text-xs font-semibold",
          quote.from === "customer" ? "text-[#06cf9c]" : quote.from === "staff" ? "text-[#1f7aec]" : "text-[#008069] dark:text-[#25d366]"
        )}
      >
        {who}
      </span>
      <span className="line-clamp-2 text-xs text-black/60 dark:text-white/65">{plainWhatsApp(quote.text)}</span>
    </>
  );
  const box = cn(
    "m-1 mb-0 flex flex-col items-start gap-0.5 rounded-md border-l-4 px-2 py-1 text-left",
    quote.from === "customer" ? "border-[#06cf9c]" : quote.from === "staff" ? "border-[#1f7aec]" : "border-[#008069]",
    ours ? "bg-black/5 dark:bg-black/20" : "bg-black/5 dark:bg-white/5"
  );
  if (!quote.id) return <div className={box}>{body}</div>;
  const id = quote.id;
  return (
    <button
      type="button"
      onClick={() => goTo(id)}
      aria-label={`Ir para a mensagem respondida: ${plainWhatsApp(quote.text)}`}
      className={cn(box, "outline-none hover:bg-black/10 focus-visible:ring-[3px] focus-visible:ring-ring/50")}
    >
      {body}
    </button>
  );
}

const pageUrl = (menuImageUrl: string, page: number) => (page > 1 ? `${menuImageUrl}?pagina=${page}` : menuImageUrl);

/** Opens the menu's pages as a gallery, on the one tapped. */
function openPage(pages: number[], menuImageUrl: string, onOpenImage: (image: ViewedImage) => void) {
  const album = pages.map((page, index) => ({
    src: pageUrl(menuImageUrl, page),
    title: `Cardápio · página ${index + 1} de ${pages.length}`,
  }));
  return (index: number) =>
    onOpenImage({
      ...album[index],
      description: "Como vai para os clientes, com os itens e os preços de agora.",
      album: album.length > 1 ? album : undefined,
    });
}

/**
 * The menu's pages in WhatsApp's carousel, under the message's text: a
 * strip of cards (the page's top, as the customer's phone crops it) each
 * with the same link button; a page opens whole in the gallery.
 */
function MenuCarousel({
  cards,
  menuImageUrl,
  ours,
  onOpenImage,
}: {
  cards: NonNullable<WhatsAppConversationMessage["menuCards"]>;
  menuImageUrl: string;
  ours: boolean;
  onOpenImage: (image: ViewedImage) => void;
}) {
  const pages = Array.from({ length: cards.pages }, (_, index) => index + 1);
  const open = openPage(pages, menuImageUrl, onOpenImage);
  return (
    <div
      role="group"
      aria-label="Páginas do cardápio"
      className={cn(
        "mt-1 flex max-w-[min(85%,34rem)] snap-x gap-1.5 overflow-x-auto overscroll-x-contain pb-1 [scrollbar-width:thin]",
        ours && "self-end"
      )}
    >
      {pages.map((page, index) => (
        <div
          key={page}
          className="flex w-40 shrink-0 snap-start flex-col overflow-hidden rounded-xl bg-white text-[#111b21] shadow-xs dark:bg-[#202c33] dark:text-[#e9edef]"
        >
          <button
            type="button"
            onClick={() => open(index)}
            aria-label={`Abrir a página ${page} do cardápio`}
            className="group/page relative m-1 mb-0 aspect-square overflow-hidden rounded-lg focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none"
          >
            <ChatImage
              src={pageUrl(menuImageUrl, page)}
              alt={`Cardápio, página ${page}`}
              width={320}
              height={569}
              unoptimized
              className="size-full object-cover object-top group-hover/page:scale-[1.03]"
            />
          </button>
          <a
            href={cards.url === "#" || !cards.url ? undefined : cards.url}
            target="_blank"
            rel="noopener noreferrer"
            tabIndex={index === 0 ? undefined : -1}
            className="flex items-center justify-center gap-1.5 py-1.5 text-sm font-medium text-[#008069] hover:bg-black/5 dark:text-[#00a884] dark:hover:bg-white/5"
          >
            <ExternalLink className="size-4" aria-hidden /> {cards.label}
          </a>
        </div>
      ))}
    </div>
  );
}

/**
 * The menu's pages sent as photos, like WhatsApp's album: up to four in a
 * grid, "+N" on the last when there are more; each opens the album whole,
 * on that page, to go through all of them.
 */
function MenuAlbum({
  pages,
  menuImageUrl,
  onOpenImage,
}: {
  pages: number[];
  menuImageUrl: string;
  onOpenImage: (image: ViewedImage) => void;
}) {
  const shown = pages.slice(0, 4);
  const more = pages.length - shown.length;
  const open = openPage(pages, menuImageUrl, onOpenImage);
  return (
    <div className={cn("grid w-72 gap-0.5 p-0.5", shown.length > 1 && "grid-cols-2")}>
      {shown.map((page, index) => (
        <button
          key={page}
          type="button"
          onClick={() => open(index)}
          aria-label={
            more > 0 && index === shown.length - 1
              ? `Ver as outras ${more + 1} páginas do cardápio`
              : `Abrir a página ${page} do cardápio`
          }
          className={cn(
            "group/page relative overflow-hidden rounded-lg focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none",
            shown.length === 1 ? "aspect-[9/16] max-h-80" : "aspect-square",
            shown.length === 3 && index === 0 && "col-span-2 aspect-[2/1]"
          )}
        >
          <ChatImage
            src={pageUrl(menuImageUrl, page)}
            alt={`Cardápio, página ${page}`}
            width={540}
            height={960}
            unoptimized
            className="size-full object-cover object-top group-hover/page:scale-[1.03]"
          />
          {more > 0 && index === shown.length - 1 && (
            <span
              aria-hidden
              className="absolute inset-0 flex items-center justify-center bg-black/50 text-2xl font-semibold text-white transition-colors group-hover/page:bg-black/40"
            >
              +{more}
            </span>
          )}
        </button>
      ))}
    </div>
  );
}

/** A photo that opens whole on a click. */
function PhotoButton({ src, alt, onOpen, className }: { src: string; alt: string; onOpen: () => void; className?: string }) {
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={`Abrir ${alt.toLowerCase()}`}
      className="group/photo relative block w-full overflow-hidden focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none focus-visible:ring-inset"
    >
      <ChatImage
        key={src}
        src={src}
        alt={alt}
        width={540}
        height={720}
        unoptimized
        className={cn("w-full group-hover/photo:scale-[1.02]", className)}
      />
    </button>
  );
}

/**
 * One message as WhatsApp draws it: the customer's on the left, ours on the
 * right (the bot's and a person's told apart by a label), with the menu's
 * picture, the buttons the customer saw and the ticks.
 */
export function MessageBubble({
  message,
  menuImageUrl,
  hydrated,
  first,
  onOpenImage,
  onRetry,
  onReply,
  pages,
}: {
  message: WhatsAppConversationMessage;
  /** Answers this message (WhatsApp's quote); absent when it can't be (not sent, window closed). */
  onReply?: () => void;
  /** The menu's pages this bubble shows as an album (consecutive ones joined by the thread). */
  pages?: number[];
  menuImageUrl: string;
  hydrated: boolean;
  /** The first of a run from the same side: it gets the tail. */
  first: boolean;
  onOpenImage: (image: ViewedImage) => void;
  /** Sends again a reply that didn't go; absent when it can't (the window closed). */
  onRetry?: () => void;
}) {
  const ours = message.from !== "customer";
  const media = message.media;
  // A file on its way from the panel shows as it is (no "baixando"); a document has its card.
  const missing =
    media && !media.path && !(ours && !media.problem) ? MISSING[media.kind][media.problem ?? "waiting"] : null;
  return (
    <div className={cn("flex w-full flex-col", ours ? "items-end" : "items-start", first ? "mt-2.5" : "mt-0.5")}>
      <div className={cn("group/message flex w-full items-center gap-1", ours && "flex-row-reverse")}>
      <div
        className={cn(
          "relative flex max-w-[min(85%,34rem)] flex-col overflow-hidden rounded-xl text-sm shadow-xs",
          ours
            ? "bg-[#d9fdd3] text-[#111b21] dark:bg-[#005c4b] dark:text-[#e9edef]"
            : "bg-white text-[#111b21] dark:bg-[#202c33] dark:text-[#e9edef]",
          first && (ours ? "rounded-tr-sm" : "rounded-tl-sm")
        )}
      >
        <span className="sr-only">{message.author ?? WHO[message.from]}:</span>
        {message.replyTo && <Quote quote={message.replyTo} ours={ours} />}
        {message.menuImage && (
          <PhotoButton
            src={menuImageUrl}
            alt="Imagem do cardápio"
            className="max-h-72 object-cover object-top"
            onOpen={() =>
              onOpenImage({
                src: menuImageUrl,
                title: "Imagem do cardápio",
                description: "A que vai para os clientes, com os itens e os preços de agora.",
              })
            }
          />
        )}
        {(pages ?? (message.menuPage !== null ? [message.menuPage] : null)) && (
          <MenuAlbum
            pages={pages ?? [message.menuPage!]}
            menuImageUrl={menuImageUrl}
            onOpenImage={onOpenImage}
          />
        )}
        {media?.kind === "image" && media.path && (
          <PhotoButton
            src={mediaUrl(media.path)}
            alt={ours ? "Foto enviada" : "Foto do cliente"}
            className={cn("max-h-80 object-cover", message.deleted && "opacity-50")}
            onOpen={() =>
              onOpenImage({
                src: mediaUrl(media.path!),
                title: ours ? "Foto enviada" : "Foto do cliente",
                description: message.text || "Enviada pelo WhatsApp. Fica guardada por 30 dias.",
              })
            }
          />
        )}
        {media?.kind === "document" && (
          <DocumentCard name={media.name} href={media.path ? mediaUrl(media.path) : null} ours={ours} />
        )}
        <div className="flex flex-col gap-0.5 px-2.5 pt-1.5 pb-1">
          {first && ours && (
            <span
              className={cn(
                "flex items-center gap-1 text-xs font-semibold",
                message.from === "staff" ? "text-[#1f7aec]" : "text-[#008069] dark:text-[#25d366]"
              )}
            >
              {/* Written in the WhatsApp Business app on the store's phone (coexistence). */}
              {message.fromPhone && <Smartphone className="size-3" aria-hidden />}
              {message.from === "staff" ? (message.author ?? "Equipe") : "Atendimento automático"}
            </span>
          )}
          {/* Still readable by the team, but told apart: the customer (or the store) took it back. */}
          {message.deleted && (
            <span className="flex items-center gap-1 text-xs font-medium text-black/60 dark:text-white/65">
              <Ban className="size-3.5" aria-hidden />
              {ours ? "Mensagem apagada pela loja" : "Mensagem apagada pelo cliente"}
            </span>
          )}
          {media?.kind === "audio" && media.path && <AudioPlayer key={media.path} src={mediaUrl(media.path)} />}
          {missing && (
            <span className="flex items-center gap-1.5 py-1 text-xs text-black/55 dark:text-white/60">
              {media?.problem ? (
                media.kind === "audio" ? (
                  <Mic className="size-3.5" aria-hidden />
                ) : media.kind === "document" ? (
                  <FileText className="size-3.5" aria-hidden />
                ) : (
                  <ImageOff className="size-3.5" aria-hidden />
                )
              ) : (
                <Spinner className="size-3.5" />
              )}
              {missing}
            </span>
          )}
          {message.audio && (
            <span className="flex items-center gap-1 text-xs font-medium text-black/50 dark:text-white/60">
              <Mic className="size-3.5" aria-hidden />
              {message.text ? "Transcrição" : media?.transcript === "pending" ? "Transcrevendo…" : "Sem transcrição"}
            </span>
          )}
          {message.tapped && (
            <span className="flex items-center gap-1 text-xs text-black/50 dark:text-white/60">
              <MousePointerClick className="size-3.5" aria-hidden /> Tocou no botão
            </span>
          )}
          <p className={cn("break-words whitespace-pre-line", message.audio && "italic opacity-90", message.deleted && "text-black/55 italic dark:text-white/55")}>
            <WhatsAppText text={message.text} />
            {/* Room for the time, like WhatsApp: the text never runs under it. */}
            <span className={cn("inline-block", message.edited ? "w-28" : "w-16")} aria-hidden />
          </p>
          <span className="-mt-4 flex items-center justify-end gap-1 self-end text-[0.68rem] text-black/45 tabular-nums dark:text-white/55">
            {message.edited && <span>Editada</span>}
            {hydrated ? timeOf(message.at) : null}
            {ours && <Ticks status={message.status} />}
          </span>
        </div>
        {message.buttons.length > 0 && (
          <div className="flex flex-col border-t border-black/10 dark:border-white/10">
            {message.buttons.map((title, index) => (
              <span
                key={index}
                className="border-black/10 py-1.5 text-center text-sm font-medium text-[#008069] not-first:border-t dark:border-white/10 dark:text-[#00a884]"
              >
                {title}
              </span>
            ))}
          </div>
        )}
        {message.list && <ListButton list={message.list} />}
        {message.link && (
          <a
            href={message.link.url === "#" ? undefined : message.link.url}
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center justify-center gap-1.5 border-t border-black/10 py-1.5 text-sm font-medium text-[#008069] hover:bg-black/5 dark:border-white/10 dark:text-[#00a884] dark:hover:bg-white/5"
          >
            <ExternalLink className="size-4" aria-hidden /> {message.link.label}
          </a>
        )}
      </div>
      {onReply && (
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          onClick={onReply}
          aria-label="Responder"
          title="Responder"
          className="shrink-0 rounded-full bg-white/80 text-[#54656f] opacity-0 shadow-xs transition-opacity group-hover/message:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100 dark:bg-[#202c33]/80 dark:text-[#aebac1]"
        >
          <Reply />
        </Button>
      )}
      </div>
      {message.menuCards && (
        <MenuCarousel cards={message.menuCards} menuImageUrl={menuImageUrl} ours={ours} onOpenImage={onOpenImage} />
      )}
      {message.error && <NotSent error={message.error} onRetry={onRetry} />}
    </div>
  );
}

/**
 * A list's button, as WhatsApp draws it under the text; the choices it
 * opens show in a popover (what the customer could pick).
 */
function ListButton({ list }: { list: NonNullable<WhatsAppConversationMessage["list"]> }) {
  return (
    <Popover>
      <PopoverTrigger
        render={
          <button
            type="button"
            className="flex items-center justify-center gap-1.5 border-t border-black/10 py-1.5 text-sm font-medium text-[#008069] outline-none hover:bg-black/5 focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:ring-inset dark:border-white/10 dark:text-[#00a884] dark:hover:bg-white/5"
          />
        }
      >
        <List className="size-4" aria-hidden /> {list.label}
      </PopoverTrigger>
      <PopoverContent side="top" className="flex w-64 flex-col gap-1 text-sm">
        <span className="font-medium">Opções da lista</span>
        <ul className="flex flex-col">
          {list.rows.map((row, index) => (
            <li key={index} className="border-b py-1.5 last:border-b-0">
              {row}
            </li>
          ))}
        </ul>
      </PopoverContent>
    </Popover>
  );
}

/**
 * Under a reply that didn't go, like WhatsApp: "Não enviada" (why, in a
 * popover that opens on hover or tap) and "Tentar de novo".
 */
function NotSent({ error, onRetry }: { error: string; onRetry?: () => void }) {
  return (
    <div className="mt-1 flex items-center gap-1 rounded-full bg-white/85 py-0.5 pr-1 pl-2 text-xs shadow-xs backdrop-blur dark:bg-[#182229]/90">
      <Popover>
        <PopoverTrigger
          openOnHover
          delay={10}
          closeDelay={100}
          render={
            <button
              type="button"
              className="flex items-center gap-1 rounded-full font-medium text-destructive outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50"
            />
          }
        >
          <CircleAlert className="size-3.5" aria-hidden />
          Não enviada
        </PopoverTrigger>
        <PopoverContent side="top" align="end" className="flex w-72 flex-col gap-1 text-sm">
          <span className="font-medium">Por que não foi</span>
          <span className="text-muted-foreground">{error}</span>
        </PopoverContent>
      </Popover>
      {onRetry && (
        <>
          <span aria-hidden className="text-black/30 dark:text-white/30">
            ·
          </span>
          <button
            type="button"
            onClick={onRetry}
            className="flex items-center gap-1 rounded-full px-1.5 py-0.5 font-medium text-[#008069] outline-none transition-colors hover:bg-[#008069]/10 focus-visible:ring-[3px] focus-visible:ring-ring/50 dark:text-[#25d366] dark:hover:bg-[#25d366]/10"
          >
            <RotateCw className="size-3.5" aria-hidden />
            Tentar de novo
          </button>
        </>
      )}
    </div>
  );
}

/** "digitando…" while the bot answers. */
export function TypingBubble() {
  return (
    <div className="mt-2.5 flex justify-end" role="status">
      <span className="sr-only">O atendimento automático está respondendo</span>
      <span aria-hidden className="flex items-center gap-1 rounded-xl rounded-tr-sm bg-[#d9fdd3] px-3 py-2.5 shadow-xs dark:bg-[#005c4b]">
        {[0, 1, 2].map((dot) => (
          <span
            key={dot}
            className="size-1.5 animate-bounce rounded-full bg-[#008069] motion-reduce:animate-none dark:bg-[#e9edef]"
            style={{ animationDelay: `${dot * 150}ms` }}
          />
        ))}
      </span>
    </div>
  );
}
