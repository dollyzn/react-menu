"use client";

import { useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react-sync";
import { History, ThumbsDown, ThumbsUp } from "lucide-react";
import { toast } from "sonner";
import type { AssistantFeedbackReason, AssistantMessageFeedback } from "@react-menu/contracts";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverDescription, PopoverHeader, PopoverTitle, PopoverTrigger } from "@/components/ui/popover";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { FEEDBACK_REASONS, FEEDBACK_RETENTION_DAYS } from "@/lib/assistant-feedback";
import { cn } from "@/lib/utils";
import { useClearAssistantRatingMutation, useRateAssistantAnswerMutation } from "@/redux/features/assistant/assistantApi";
import { errorCode, getErrorMessage } from "@/utils/get-error-message";

/** The answer is saved when its stream ends: a tap right after may arrive first. */
const RETRY_DELAYS_MS = [400, 900, 1800];

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Retries while the answer isn't saved yet (404 for a moment after it ends). */
async function whenSaved<T>(run: () => Promise<T>) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await run();
    } catch (error) {
      const delay = RETRY_DELAYS_MS[attempt];
      if (errorCode(error) !== "E_NOT_FOUND" || delay === undefined) throw error;
      await wait(delay);
    }
  }
}

/** A few dots fly out of the 👍 (nothing with reduced motion). */
function Burst() {
  return (
    <span aria-hidden className="pointer-events-none absolute inset-0">
      {[0, 1, 2, 3, 4, 5].map((index) => {
        const angle = (index / 6) * Math.PI * 2 - Math.PI / 2;
        return (
          <motion.span
            key={index}
            className={cn("absolute top-1/2 left-1/2 size-1 rounded-full", index % 2 ? "bg-success" : "bg-primary")}
            initial={{ x: "-50%", y: "-50%", opacity: 1, scale: 1 }}
            animate={{ x: `calc(-50% + ${Math.cos(angle) * 16}px)`, y: `calc(-50% + ${Math.sin(angle) * 16}px)`, opacity: 0, scale: 0.4 }}
            transition={{ duration: 0.55, ease: [0.22, 1, 0.36, 1] }}
          />
        );
      })}
    </span>
  );
}

/**
 * 👍/👎 under one of Pipo's answers. A 👍 is one tap (Pipo smiles); a 👎
 * asks what went wrong (optional) and says the answer is kept for review.
 * Tapping the chosen 👍 again takes it back; the 👎's card can too.
 */
export function AnswerFeedback({
  storeId,
  conversationId,
  messageId,
  value,
  onChange,
  onThanks,
}: {
  storeId: string;
  conversationId: string;
  messageId: string;
  value: AssistantMessageFeedback | null;
  onChange: (value: AssistantMessageFeedback | null) => void;
  /** A 👍 went in: Pipo's moment of happy face. */
  onThanks?: () => void;
}) {
  const reduce = useReducedMotion();
  const [rate] = useRateAssistantAnswerMutation();
  const [clear] = useClearAssistantRatingMutation();
  const [open, setOpen] = useState(false);
  const [reasons, setReasons] = useState<AssistantFeedbackReason[]>([]);
  const [comment, setComment] = useState("");
  /** Bumps on each 👍, replaying its burst. */
  const [cheer, setCheer] = useState(0);
  const [thanked, setThanked] = useState(false);
  const answer = { storeId, conversationId, messageId };

  // One request at a time, in the order of the taps: an undo never lands
  // before the 👍 it undoes (that one may still be retrying).
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const latest = useRef(0);
  /** What the API has: the screen goes back to it when the last tap fails. */
  const saved = useRef(value);

  // Shown at once; put back if the API refuses (only the last tap's failure shows).
  const save = (next: AssistantMessageFeedback | null) => {
    const tap = ++latest.current;
    onChange(next);
    const send = async () => {
      if (next) await whenSaved(() => rate({ ...answer, data: next }).unwrap());
      else await whenSaved(() => clear(answer).unwrap());
    };
    const done = queue.current.then(send).then(
      () => {
        saved.current = next;
        return true;
      },
      (error: unknown) => {
        if (tap === latest.current) {
          onChange(saved.current);
          toast.error(getErrorMessage(error, "Não foi possível salvar a avaliação."));
        }
        return false;
      }
    );
    queue.current = done;
    return done;
  };

  const thank = () => {
    setThanked(true);
    setTimeout(() => setThanked(false), 2200);
  };

  const up = async () => {
    if (value?.rating === "up") return void save(null);
    setCheer((count) => count + 1);
    onThanks?.();
    if (await save({ rating: "up", reasons: [], comment: null })) thank();
  };

  // As it was when the popover opened: saving flips `value` while it fades out.
  const [wasDown, setWasDown] = useState(false);

  const openDown = (next: boolean) => {
    if (next) {
      setWasDown(value?.rating === "down");
      setReasons(value?.rating === "down" ? value.reasons : []);
      setComment(value?.rating === "down" ? (value.comment ?? "") : "");
    }
    setOpen(next);
  };

  const sendDown = async () => {
    setOpen(false);
    if (await save({ rating: "down", reasons, comment: comment.trim() || null })) thank();
  };

  const removeDown = () => {
    setOpen(false);
    void save(null);
  };

  const isUp = value?.rating === "up";
  const isDown = value?.rating === "down";

  return (
    <span className="inline-flex items-center">
      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="Boa resposta"
              aria-pressed={isUp}
              className={cn("relative", isUp && "text-success hover:text-success")}
              onClick={() => void up()}
            />
          }
        >
          <motion.span
            key={cheer}
            className="inline-flex"
            initial={reduce || cheer === 0 ? false : { scale: 0.6, rotate: -18 }}
            animate={{ scale: 1, rotate: 0 }}
            transition={{ type: "spring", stiffness: 520, damping: 14 }}
          >
            <ThumbsUp className={cn(isUp && "fill-success/20")} />
          </motion.span>
          {!reduce && cheer > 0 && isUp && <Burst key={`burst-${cheer}`} />}
        </TooltipTrigger>
        <TooltipContent>{isUp ? "Tirar avaliação" : "Boa resposta"}</TooltipContent>
      </Tooltip>

      <Popover open={open} onOpenChange={openDown}>
        <Tooltip>
          <TooltipTrigger
            render={
              <PopoverTrigger
                render={
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label="Resposta ruim"
                    aria-pressed={isDown}
                    className={cn(isDown && "text-destructive hover:text-destructive")}
                  />
                }
              />
            }
          >
            <ThumbsDown className={cn(isDown && "fill-destructive/15")} />
          </TooltipTrigger>
          <TooltipContent>{isDown ? "Mudar avaliação" : "Resposta ruim"}</TooltipContent>
        </Tooltip>
        <PopoverContent align="start" side="top" className="w-80 gap-3 p-3">
          <PopoverHeader>
            <PopoverTitle>O que não foi bom?</PopoverTitle>
            <PopoverDescription>Marque o que quiser, ou só envie: já ajuda o Pipo a melhorar.</PopoverDescription>
          </PopoverHeader>
          <ToggleGroup
            multiple
            aria-label="Motivos"
            value={reasons}
            onValueChange={(next) => setReasons(next as AssistantFeedbackReason[])}
            variant="outline"
            size="sm"
            spacing={1.5}
            className="w-full flex-wrap justify-start"
          >
            {FEEDBACK_REASONS.map(({ value: reason, label, icon: Icon }) => (
              <ToggleGroupItem
                key={reason}
                value={reason}
                className="rounded-full px-2.5 text-xs aria-pressed:border-primary/40 aria-pressed:bg-primary/10 aria-pressed:text-primary"
              >
                <Icon /> {label}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
          <Textarea
            aria-label="Comentário"
            placeholder="O que você esperava? (opcional)"
            value={comment}
            maxLength={500}
            rows={3}
            className="min-h-0 resize-none text-sm"
            onChange={(event) => setComment(event.target.value)}
          />
          <p className="flex gap-1.5 text-xs text-muted-foreground">
            <History className="mt-0.5 size-3.5 shrink-0" aria-hidden />
            <span>
              A pergunta e esta resposta ficam guardadas por {FEEDBACK_RETENTION_DAYS} dias para a equipe do React Menu revisar. Apagar a
              conversa apaga também.
            </span>
          </p>
          <div className="flex items-center gap-2">
            {wasDown && (
              <Button variant="ghost" size="sm" className="text-muted-foreground" onClick={removeDown}>
                Tirar avaliação
              </Button>
            )}
            <div className="ml-auto flex gap-2">
              <Button variant="outline" size="sm" onClick={() => setOpen(false)}>
                Cancelar
              </Button>
              <Button size="sm" onClick={() => void sendDown()}>
                Enviar
              </Button>
            </div>
          </div>
        </PopoverContent>
      </Popover>

      <AnimatePresence>
        {thanked && (
          <motion.span
            role="status"
            className="ml-1 text-xs whitespace-nowrap text-muted-foreground"
            initial={reduce ? false : { opacity: 0, x: -4 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.25 }}
          >
            Valeu pelo retorno!
          </motion.span>
        )}
      </AnimatePresence>
    </span>
  );
}
