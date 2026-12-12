"use client";

import { useEffect, useRef } from "react";
import { BookOpenText, SendHorizontal } from "lucide-react";
import { toast } from "sonner";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupTextarea } from "@/components/ui/input-group";
import { Kbd } from "@/components/ui/kbd";
import { randomId } from "@/lib/idempotency";
import { useReplyToConversationMutation } from "@/redux/features/conversations/conversationsApi";
import { useAppSelector } from "@/redux/hooks";
import { getErrorMessage } from "@/utils/get-error-message";

/**
 * A person's answer, sent through the store's number. Enter sends (a new
 * line with Shift+Enter; on touch screens Enter is a new line). The bot
 * steps aside while a person talks; the composer says so. Closed when the
 * 24-hour window is over: only the customer can reopen it. The text is the
 * page's (a draft per conversation, and Pipo's suggestions land in it).
 */
export function ReplyComposer({
  storeId,
  conversationId,
  windowOpen,
  botActive,
  text,
  onTextChange: setText,
  focusSignal,
}: {
  storeId: string;
  conversationId: string;
  windowOpen: boolean;
  botActive: boolean;
  text: string;
  onTextChange: (text: string) => void;
  /** Changes when text was put in from outside: focus the field, the cursor at the end. */
  focusSignal: number;
}) {
  const [reply, { isLoading }] = useReplyToConversationMutation();
  const author = useAppSelector((state) => state.auth.user?.name ?? "Você");
  const field = useRef<HTMLTextAreaElement>(null);

  // Only a change while it is on screen: a signal from another conversation doesn't grab the focus.
  const seenSignal = useRef(focusSignal);
  useEffect(() => {
    const element = field.current;
    if (focusSignal === seenSignal.current || !element) return;
    seenSignal.current = focusSignal;
    element.focus();
    element.setSelectionRange(element.value.length, element.value.length);
  }, [focusSignal]);

  const send = async (input: { text: string } | { menu: true }) => {
    if ("text" in input && !input.text.trim()) return;
    const key = randomId();
    if ("text" in input) setText("");
    try {
      await reply({ storeId, id: conversationId, input, key, author }).unwrap();
    } catch (error) {
      if ("text" in input) setText(input.text);
      toast.error(getErrorMessage(error, "Não consegui enviar a mensagem."));
    }
    field.current?.focus();
  };

  if (!windowOpen) {
    return (
      <p className="border-t bg-muted/40 px-4 py-3 text-center text-sm text-muted-foreground">
        Passaram 24 horas da última mensagem do cliente. O WhatsApp só deixa a loja responder de novo quando ele
        escrever.
      </p>
    );
  }

  return (
    <form
      className="flex flex-col gap-1.5 border-t bg-background p-3"
      onSubmit={(event) => {
        event.preventDefault();
        void send({ text });
      }}
    >
      <InputGroup>
        <InputGroupTextarea
          ref={field}
          value={text}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            const touch = window.matchMedia("(pointer: coarse)").matches;
            if (event.key === "Enter" && !event.shiftKey && !touch && !event.nativeEvent.isComposing) {
              event.preventDefault();
              void send({ text });
            }
          }}
          placeholder="Escreva uma resposta…"
          aria-label="Resposta ao cliente"
          maxLength={4000}
          rows={1}
          className="max-h-40 min-h-11"
        />
        <InputGroupAddon align="block-end" className="justify-between">
          <InputGroupButton
            variant="ghost"
            size="sm"
            disabled={isLoading}
            onClick={() => void send({ menu: true })}
          >
            <BookOpenText /> Enviar cardápio
          </InputGroupButton>
          <InputGroupButton
            type="submit"
            variant="default"
            size="icon-sm"
            className="rounded-full bg-whatsapp text-whatsapp-foreground hover:bg-whatsapp/90"
            disabled={!text.trim()}
            aria-label="Enviar mensagem"
          >
            <SendHorizontal />
          </InputGroupButton>
        </InputGroupAddon>
      </InputGroup>
      <p className="flex flex-wrap items-center justify-between gap-2 px-1 text-xs text-muted-foreground">
        <span>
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
