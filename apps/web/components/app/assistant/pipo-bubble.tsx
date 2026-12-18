"use client";

import { type ReactNode, type Ref, useEffect, useState } from "react";
import { X } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react-sync";
import { Button } from "@/components/ui/button";
import type { PipoMood } from "@/lib/pipo";
import { PipoAvatar } from "./pipo-avatar";

export type PipoBubbleContent = {
  /** Another key is another bubble (it comes in again). */
  key: string;
  mood: PipoMood;
  title: string;
  body: ReactNode;
  actions?: ReactNode;
  /** A bar across the bubble's bottom (the brief: "Não mostrar mais" and its action). */
  footer?: ReactNode;
  /** Goes by itself after this long (while the pointer or focus is on it, it waits). */
  autoHideMs?: number;
};

/**
 * Pipo speaking from the header's button, in a speech bubble under it: an
 * answer that came while the sheet was closed, a milestone, the morning
 * brief. Live face, a close button, Escape inside it; the text is also
 * announced by the panel's status region. On phones it spans the screen.
 */
export function PipoBubble({
  bubble,
  onClose,
  faceRef,
}: {
  bubble: PipoBubbleContent | null;
  onClose: (timedOut: boolean) => void;
  /** His face in the bubble (a party starts there). */
  faceRef?: Ref<HTMLSpanElement>;
}) {
  const reduce = useReducedMotion();
  const [held, setHeld] = useState(false);
  const key = bubble?.key;
  const autoHideMs = bubble?.autoHideMs;
  useEffect(() => {
    if (!key || !autoHideMs || held) return;
    const timer = setTimeout(() => onClose(true), autoHideMs);
    return () => clearTimeout(timer);
  }, [key, autoHideMs, held, onClose]);

  return (
    <AnimatePresence onExitComplete={() => setHeld(false)}>
      {bubble && (
        <motion.section
          key={bubble.key}
          aria-label={`Aviso do Pipo: ${bubble.title}`}
          initial={reduce ? { opacity: 0 } : { opacity: 0, y: -8, scale: 0.9 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={reduce ? { opacity: 0 } : { opacity: 0, y: -6, scale: 0.95, transition: { duration: 0.15 } }}
          transition={{ type: "spring", stiffness: 420, damping: 30 }}
          style={{ transformOrigin: "calc(100% - 1.75rem) 0" }}
          onPointerEnter={() => setHeld(true)}
          onPointerLeave={() => setHeld(false)}
          onFocus={() => setHeld(true)}
          onBlur={(event) => !event.currentTarget.contains(event.relatedTarget) && setHeld(false)}
          onKeyDown={(event) => {
            if (event.key !== "Escape") return;
            event.stopPropagation();
            onClose(false);
          }}
          className="z-50 rounded-xl border bg-popover p-3 text-popover-foreground shadow-lg max-sm:fixed max-sm:inset-x-3 max-sm:top-14 sm:absolute sm:top-full sm:right-0 sm:mt-3 sm:w-88"
        >
          {/* The bubble's tail, toward Pipo on the button. */}
          <span aria-hidden className="absolute -top-1.5 right-5 size-3 rotate-45 border-t border-l bg-popover max-sm:hidden" />
          <div className="flex gap-3">
            <span ref={faceRef} className="size-10 shrink-0">
              <PipoAvatar mood={bubble.mood} size={40} interactive={false} floorShadow={false} />
            </span>
            <div className="min-w-0 flex-1 pr-5">
              <p className="text-sm leading-snug font-medium">{bubble.title}</p>
              <div className="mt-1 text-sm text-muted-foreground">{bubble.body}</div>
              {bubble.actions && <div className="mt-3 flex flex-wrap items-center gap-2">{bubble.actions}</div>}
            </div>
          </div>
          {bubble.footer && (
            <div className="-mx-3 mt-3 -mb-3 flex items-center justify-between gap-2 rounded-b-xl border-t bg-muted/40 px-3 py-2">
              {bubble.footer}
            </div>
          )}
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label="Fechar o aviso"
            className="absolute top-2 right-2 text-muted-foreground"
            onClick={() => onClose(false)}
          >
            <X />
          </Button>
        </motion.section>
      )}
    </AnimatePresence>
  );
}
