"use client";

import { useEffect, useRef, useState } from "react";
import { motion, useReducedMotion } from "motion/react-sync";
import { BookOpenText, Clock3, FileText, Paperclip, Reply, SendHorizontal, X } from "lucide-react";
import type { WhatsAppConversationMessage } from "@react-menu/contracts";
import { toast } from "sonner";
import Image from "@/components/app/image";
import { plainWhatsApp } from "@/components/app/whatsapp/whatsapp-text";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { Kbd } from "@/components/ui/kbd";
import { useMessageScroller } from "@/components/ui/message-scroller";
import { randomId } from "@/lib/idempotency";
import { compressImage, ImageCompressError } from "@/lib/image-compress";
import { cn } from "@/lib/utils";
import {
  useReplyToConversationMutation,
  useSendConversationAttachmentMutation,
} from "@/redux/features/conversations/conversationsApi";
import { useAppSelector } from "@/redux/hooks";
import { getErrorMessage } from "@/utils/get-error-message";
import { isEnter } from "@/lib/enter-key";

/** Who wrote a quoted message, as its bar says it. */
export function quoteAuthor(quote: NonNullable<WhatsAppConversationMessage["replyTo"]>) {
  if (quote.from === "customer") return quote.author ?? "cliente";
  if (quote.from === "bot") return "atendimento automático";
  if (quote.from === "staff") return quote.author ?? "equipe";
  return "uma mensagem anterior";
}

/** What the API takes (it checks again): photos become JPEG, documents go as they are. */
// No CSV: Meta refuses it (and so does the API).
const DOCUMENTS = [".pdf", ".txt", ".doc", ".docx", ".xls", ".xlsx", ".ppt", ".pptx"];
const ACCEPT = ["image/jpeg", "image/png", "image/webp", ...DOCUMENTS].join(",");
const MAX_PHOTO = 5_000_000;
const MAX_DOCUMENT = 10_000_000;

type Attachment = { file: File; preview: string | null };

const sizeOf = (bytes: number) =>
  bytes >= 1_000_000 ? `${(bytes / 1_000_000).toFixed(1).replace(".", ",")} MB` : `${Math.max(1, Math.round(bytes / 1000))} kB`;

/** A photo as the JPEG WhatsApp shows as a photo; a document checked by its name and size. */
async function prepare(file: File): Promise<Attachment> {
  if (file.type.startsWith("image/")) {
    const blob = await compressImage(file, { jpeg: true });
    if (blob.size > MAX_PHOTO) throw new ImageCompressError("Foto grande demais: até 5 MB.");
    const name = `${file.name.replace(/\.[^.]+$/, "") || "foto"}.jpg`;
    const photo = new File([blob], name, { type: "image/jpeg" });
    return { file: photo, preview: URL.createObjectURL(photo) };
  }
  const extension = file.name.slice(file.name.lastIndexOf(".")).toLowerCase();
  if (!DOCUMENTS.includes(extension)) {
    throw new ImageCompressError("Esse tipo de arquivo não vai pelo WhatsApp. Envie uma foto, PDF, Word, Excel ou texto.");
  }
  if (file.size > MAX_DOCUMENT) throw new ImageCompressError("Arquivo grande demais: até 10 MB.");
  return { file, preview: null };
}

/**
 * A person's answer, sent through the store's number: text, the menu's
 * card, or a photo or document with a caption (the clip, or pasted). Enter
 * sends (a new line with Shift+Enter; on touch screens Enter is a new line).
 * The bot steps aside while a person talks; the composer says so. Closed
 * when the 24-hour window is over: only the customer can reopen it. The
 * text is the box's own while typing (a letter re-renders only the box, not
 * the thread); the page keeps it as the conversation's draft when the box
 * loses focus or goes away, and puts Pipo's suggestions in it
 * (`focusSignal`).
 */
export function ReplyComposer({
  storeId,
  conversationId,
  windowOpen,
  botActive,
  text: draft,
  onTextChange: keepDraft,
  focusSignal,
  quoting,
  onQuoting,
}: {
  storeId: string;
  conversationId: string;
  /** The message being answered (WhatsApp's quote), from a bubble's "Responder"; null for none. */
  quoting: NonNullable<WhatsAppConversationMessage["replyTo"]> | null;
  /** Sets or clears it (sent, cancelled, or given back after a failure). */
  onQuoting: (quote: NonNullable<WhatsAppConversationMessage["replyTo"]> | null) => void;
  windowOpen: boolean;
  botActive: boolean;
  /** The conversation's draft: where the box starts, and what Pipo put in. */
  text: string;
  /** Keeps the draft on the page (on blur, when the box goes away, after sending). */
  onTextChange: (text: string) => void;
  /** Changes when text was put in from outside: take it, focus the field, the cursor at the end. */
  focusSignal: number;
}) {
  const [reply, { isLoading }] = useReplyToConversationMutation();
  const [sendAttachment] = useSendConversationAttachmentMutation();
  const author = useAppSelector((state) => state.auth.user?.name ?? "Você");
  const field = useRef<HTMLTextAreaElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const reduceMotion = useReducedMotion();
  const [attachment, setAttachment] = useState<Attachment | null>(null);
  const [preparing, setPreparing] = useState(false);

  const [text, setText] = useState(draft);
  // Text put in from outside (Pipo's suggestion): taken while it is on screen.
  const [takenSignal, setTakenSignal] = useState(focusSignal);
  const fromPipo = focusSignal !== takenSignal;
  if (fromPipo) {
    setTakenSignal(focusSignal);
    setText(draft);
  }
  // A draft written from elsewhere meanwhile (a send of this conversation that failed after
  // leaving it, and came back): put back in the field, before what was typed since.
  const [seenDraft, setSeenDraft] = useState(draft);
  if (draft !== seenDraft) {
    setSeenDraft(draft);
    if (!fromPipo && draft && draft !== text) setText(text ? `${draft}\n${text}` : draft);
  }
  // A signal from another conversation doesn't grab the focus: only a change while on screen.
  const seenSignal = useRef(focusSignal);
  useEffect(() => {
    const element = field.current;
    if (focusSignal === seenSignal.current || !element) return;
    seenSignal.current = focusSignal;
    element.focus();
    element.setSelectionRange(element.value.length, element.value.length);
  }, [focusSignal]);

  // Answering a message: the field takes the focus.
  useEffect(() => {
    if (quoting) field.current?.focus();
  }, [quoting]);

  // The draft goes to the page when the box goes away (another conversation), with a photo's
  // preview that wasn't sent (the browser's copy, freed).
  const latest = useRef({ text, attachment, keepDraft });
  const mounted = useRef(true);
  useEffect(() => {
    latest.current = { text, attachment, keepDraft };
  });
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      const { text: left, attachment: unsent, keepDraft: keep } = latest.current;
      keep(left);
      if (unsent?.preview) URL.revokeObjectURL(unsent.preview);
    };
  }, []);

  /** A photo dropped from the box (removed, replaced): its preview is freed. */
  const drop = (current: Attachment | null) => {
    if (current?.preview) URL.revokeObjectURL(current.preview);
  };

  const attach = async (file: File | undefined) => {
    if (!file) return;
    setPreparing(true);
    try {
      const next = await prepare(file);
      setAttachment((current) => {
        drop(current);
        return next;
      });
      field.current?.focus();
    } catch (error) {
      toast.error(error instanceof ImageCompressError ? error.message : "Não consegui preparar o arquivo.");
    } finally {
      setPreparing(false);
    }
  };

  // Sending goes to the end and holds it, like WhatsApp: the bubble and the answers follow.
  const { scrollToEnd } = useMessageScroller();
  const follow = () => scrollToEnd({ behavior: reduceMotion ? "auto" : "smooth" });

  const send = async (input: { text: string } | { menu: true }) => {
    const key = randomId();
    if ("menu" in input) {
      // The menu goes as it is, answering nothing: an open quote would wait for the next text.
      onQuoting(null);
      follow();
      try {
        await reply({ storeId, id: conversationId, input, key, author }).unwrap();
      } catch (error) {
        toast.error(getErrorMessage(error, "Não consegui enviar o cardápio."));
      }
      return;
    }
    if (attachment) {
      if (input.text.trim().length > 1024) {
        toast.error("A legenda de um anexo vai até 1.024 caracteres: encurte o texto ou envie-o à parte.");
        return;
      }
      const sending = attachment;
      const quote = quoting;
      setAttachment(null);
      setText("");
      keepDraft("");
      onQuoting(null);
      follow();
      try {
        await sendAttachment({
          storeId,
          id: conversationId,
          file: sending.file,
          caption: input.text,
          key,
          author,
          preview: sending.preview,
          quote,
        }).unwrap();
        // Its preview is now the mutation's: freed once the API's copy replaced the bubble.
      } catch (error) {
        toast.error(getErrorMessage(error, "Não consegui enviar o arquivo."));
        if (!mounted.current) {
          // Gone to another conversation meanwhile: the words stay as its draft, the photo is freed.
          keepDraft(input.text);
          if (sending.preview) URL.revokeObjectURL(sending.preview);
          return;
        }
        setAttachment(sending);
        setText(input.text);
        onQuoting(quote);
      }
      field.current?.focus();
      return;
    }
    if (!input.text.trim()) return;
    const quote = quoting;
    setText("");
    keepDraft("");
    onQuoting(null);
    follow();
    try {
      await reply({
        storeId,
        id: conversationId,
        input: quote?.id ? { ...input, replyTo: quote.id } : input,
        key,
        author,
        quote,
      }).unwrap();
    } catch (error) {
      if (mounted.current) {
        setText(input.text);
        onQuoting(quote);
      } else {
        // Gone to another conversation meanwhile: the words stay as its draft.
        keepDraft(input.text);
      }
      toast.error(getErrorMessage(error, "Não consegui enviar a mensagem."));
    }
    field.current?.focus();
  };

  if (!windowOpen) {
    return (
      <div className="flex items-center justify-center gap-2 border-t bg-background px-4 py-3.5 text-center text-sm text-muted-foreground">
        <Clock3 className="size-4 shrink-0" aria-hidden />
        <p>
          Passaram 24 horas da última mensagem do cliente. O WhatsApp só deixa a loja responder de novo quando ele
          escrever.
        </p>
      </div>
    );
  }

  const ready = text.trim().length > 0 || attachment !== null;
  return (
    <form
      className="flex flex-col gap-1.5 border-t bg-background px-3 pt-2.5 pb-2"
      onSubmit={(event) => {
        event.preventDefault();
        void send({ text });
      }}
    >
      {quoting && (
        <motion.div
          initial={reduceMotion ? false : { opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          className="ml-13 flex items-center gap-2 rounded-xl border-l-4 border-whatsapp bg-muted/60 py-1.5 pr-1.5 pl-3 max-sm:ml-0"
        >
          <Reply className="size-4 shrink-0 text-muted-foreground" aria-hidden />
          <span className="flex min-w-0 flex-1 flex-col text-sm">
            <span className="text-xs font-semibold text-whatsapp">Respondendo a {quoteAuthor(quoting)}</span>
            <span className="truncate text-muted-foreground">{plainWhatsApp(quoting.text)}</span>
          </span>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            className="rounded-full"
            onClick={() => onQuoting(null)}
            aria-label="Cancelar resposta"
          >
            <X />
          </Button>
        </motion.div>
      )}
      {attachment && (
        <motion.div
          initial={reduceMotion ? false : { opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          className="ml-13 flex max-w-sm items-center gap-3 rounded-2xl border bg-card p-2 pr-1.5 shadow-xs max-sm:ml-0"
        >
          {attachment.preview ? (
            <Image
              src={attachment.preview}
              alt="Foto escolhida"
              width={48}
              height={48}
              unoptimized
              className="size-12 shrink-0 rounded-xl object-cover"
            />
          ) : (
            <span className="flex size-12 shrink-0 items-center justify-center rounded-xl bg-[#f15c6d] text-white">
              <FileText className="size-5" aria-hidden />
            </span>
          )}
          <span className="flex min-w-0 flex-1 flex-col text-sm">
            <span className="truncate font-medium">{attachment.preview ? "Foto" : attachment.file.name}</span>
            <span className="text-xs text-muted-foreground">
              {sizeOf(attachment.file.size)} · a legenda vai junto
            </span>
          </span>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            className="rounded-full"
            onClick={() => {
              drop(attachment);
              setAttachment(null);
            }}
            aria-label="Remover anexo"
          >
            <X />
          </Button>
        </motion.div>
      )}
      <div className="flex items-end gap-2">
        <TooltipProvider delay={300}>
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="size-11 shrink-0 rounded-full text-muted-foreground hover:text-foreground"
                  disabled={isLoading}
                  onClick={() => void send({ menu: true })}
                  aria-label="Enviar cardápio"
                />
              }
            >
              <BookOpenText />
            </TooltipTrigger>
            <TooltipContent side="top">Enviar o cardápio com a foto e os preços de agora</TooltipContent>
          </Tooltip>
        </TooltipProvider>
        <div className="flex min-h-11 flex-1 items-end rounded-3xl bg-muted/60 py-1 pr-3 pl-1 ring-1 ring-border/60 transition-shadow focus-within:bg-background focus-within:ring-2 focus-within:ring-whatsapp/50">
          <TooltipProvider delay={300}>
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="size-9 shrink-0 rounded-full text-muted-foreground hover:text-foreground"
                    disabled={preparing}
                    loading={preparing}
                    onClick={() => picker.current?.click()}
                    aria-label="Anexar foto ou documento"
                  />
                }
              >
                <Paperclip />
              </TooltipTrigger>
              <TooltipContent side="top">Foto (JPG, PNG) ou documento (PDF, Word, Excel) · também dá para colar</TooltipContent>
            </Tooltip>
          </TooltipProvider>
          <input
            ref={picker}
            type="file"
            accept={ACCEPT}
            className="hidden"
            aria-label="Escolher arquivo"
            onChange={(event) => {
              void attach(event.target.files?.[0]);
              event.target.value = "";
            }}
          />
          <textarea
            ref={field}
            value={text}
            onChange={(event) => setText(event.target.value)}
            onBlur={() => keepDraft(text)}
            onPaste={(event) => {
              const file = Array.from(event.clipboardData.files)[0];
              if (!file) return;
              event.preventDefault();
              void attach(file);
            }}
            onKeyDown={(event) => {
              if (event.key === "Escape" && quoting) {
                event.preventDefault();
                onQuoting(null);
                return;
              }
              const touch = window.matchMedia("(pointer: coarse)").matches;
              if (isEnter(event) && !event.shiftKey && !touch) {
                event.preventDefault();
                void send({ text });
              }
            }}
            placeholder={attachment ? "Legenda (opcional)…" : "Escreva uma resposta…"}
            aria-label={attachment ? "Legenda do anexo" : "Resposta ao cliente"}
            maxLength={attachment ? 1024 : 4000}
            rows={1}
            className="field-sizing-content max-h-40 min-h-9 w-full resize-none bg-transparent py-1.5 pl-1 text-[0.95rem] leading-6 outline-none placeholder:text-muted-foreground"
          />
        </div>
        <motion.div
          initial={false}
          animate={reduceMotion ? undefined : { scale: ready ? 1 : 0.9 }}
          transition={{ type: "spring", stiffness: 520, damping: 26 }}
          className="shrink-0"
        >
          <Button
            type="submit"
            size="icon"
            className="size-11 rounded-full bg-whatsapp text-whatsapp-foreground shadow-sm hover:bg-whatsapp/90 disabled:bg-muted disabled:text-muted-foreground disabled:opacity-100"
            disabled={!ready}
            aria-label={attachment ? "Enviar anexo" : "Enviar mensagem"}
          >
            <SendHorizontal />
          </Button>
        </motion.div>
      </div>
      <p className="flex flex-wrap items-center justify-between gap-2 px-14 text-xs text-muted-foreground max-sm:px-1">
        <span className="flex items-center gap-1.5">
          <span className={cn("size-1.5 rounded-full", botActive ? "bg-whatsapp" : "bg-warning")} aria-hidden />
          {botActive
            ? "Ao responder, o atendimento automático pausa nesta conversa por 12 h."
            : "O atendimento automático está pausado nesta conversa."}
        </span>
        <span className="hidden items-center gap-1 pointer-fine:flex">
          <Kbd>Enter</Kbd> envia · <Kbd>Shift</Kbd>+<Kbd>Enter</Kbd> nova linha
        </span>
      </p>
    </form>
  );
}
