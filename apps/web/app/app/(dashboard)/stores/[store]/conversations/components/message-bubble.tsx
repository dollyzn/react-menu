import { Check, CheckCheck, Clock, ExternalLink, ImageOff, Mic, MousePointerClick, TriangleAlert } from "lucide-react";
import type { WhatsAppConversationMessage } from "@react-menu/contracts";
import Image from "@/components/app/image";
import { WhatsAppText } from "@/components/app/whatsapp/whatsapp-text";
import { cn } from "@/lib/utils";
import { Spinner } from "@/components/ui/spinner";
import { AudioPlayer } from "./audio-player";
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
} as const;

/** A photo that opens whole on a click. */
function PhotoButton({ src, alt, onOpen, className }: { src: string; alt: string; onOpen: () => void; className?: string }) {
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={`Abrir ${alt.toLowerCase()}`}
      className="group/photo relative block w-full overflow-hidden focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none focus-visible:ring-inset"
    >
      <Image
        src={src}
        alt={alt}
        width={540}
        height={720}
        unoptimized
        className={cn("w-full bg-black/5 transition-transform duration-300 group-hover/photo:scale-[1.02] motion-reduce:transition-none", className)}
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
}: {
  message: WhatsAppConversationMessage;
  menuImageUrl: string;
  hydrated: boolean;
  /** The first of a run from the same side: it gets the tail. */
  first: boolean;
  onOpenImage: (image: ViewedImage) => void;
}) {
  const ours = message.from !== "customer";
  const media = message.media;
  const missing = media && !media.path ? MISSING[media.kind][media.problem ?? "waiting"] : null;
  return (
    <div className={cn("flex w-full", ours ? "justify-end" : "justify-start", first ? "mt-2.5" : "mt-0.5")}>
      <div
        className={cn(
          "relative flex max-w-[min(85%,34rem)] flex-col overflow-hidden rounded-xl text-sm shadow-xs",
          ours
            ? "bg-[#d9fdd3] text-[#111b21] dark:bg-[#005c4b] dark:text-[#e9edef]"
            : "bg-white text-[#111b21] dark:bg-[#202c33] dark:text-[#e9edef]",
          first && (ours ? "rounded-tr-sm" : "rounded-tl-sm"),
          message.status === "failed" && "ring-1 ring-destructive/50"
        )}
      >
        <span className="sr-only">{message.author ?? WHO[message.from]}:</span>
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
        {media?.kind === "image" && media.path && (
          <PhotoButton
            src={mediaUrl(media.path)}
            alt="Foto do cliente"
            className="max-h-80 object-cover"
            onOpen={() =>
              onOpenImage({
                src: mediaUrl(media.path!),
                title: "Foto do cliente",
                description: message.text || "Enviada pelo WhatsApp. Fica guardada por 30 dias.",
              })
            }
          />
        )}
        <div className="flex flex-col gap-0.5 px-2.5 pt-1.5 pb-1">
          {first && ours && (
            <span className={cn("text-xs font-semibold", message.from === "staff" ? "text-[#1f7aec]" : "text-[#008069] dark:text-[#25d366]")}>
              {message.from === "staff" ? (message.author ?? "Equipe") : "Atendimento automático"}
            </span>
          )}
          {media?.kind === "audio" && media.path && <AudioPlayer src={mediaUrl(media.path)} />}
          {missing && (
            <span className="flex items-center gap-1.5 py-1 text-xs text-black/55 dark:text-white/60">
              {media?.problem ? (
                media.kind === "audio" ? <Mic className="size-3.5" aria-hidden /> : <ImageOff className="size-3.5" aria-hidden />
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
          <p className={cn("break-words whitespace-pre-line", message.audio && "italic opacity-90")}>
            <WhatsAppText text={message.text} />
            {/* Room for the time, like WhatsApp: the text never runs under it. */}
            <span className="inline-block w-16" aria-hidden />
          </p>
          <span className="-mt-4 flex items-center justify-end gap-1 self-end text-[0.68rem] text-black/45 tabular-nums dark:text-white/55">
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
