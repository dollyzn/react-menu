"use client";

import { useEffect } from "react";
import { ChevronLeft, ChevronRight, Sparkles } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react-sync";
import { Spinner } from "@/components/ui/spinner";
import { useHorizontalScroll } from "@/hooks/use-horizontal-scroll";
import { Button } from "@/components/ui/button";

/** The strip's edges fade where there is more to scroll. */
function edgeMask(start: boolean, end: boolean) {
  if (!start && !end) return undefined;
  const from = start ? "transparent, black 32px" : "black";
  const to = end ? "black calc(100% - 32px), transparent" : "black";
  return `linear-gradient(to right, ${from}, ${to})`;
}

/**
 * One-tap questions (Suggestion pattern): outline pills that scroll
 * sideways, with a mouse too (wheel, drag, arrows on the edges). While the
 * assistant writes the next questions for its answer, the strip says so and
 * the screen's questions wait dimmed; the written ones come in one by one.
 */
export function Suggestions({
  items,
  listKey,
  onPick,
  disabled,
  fromAnswer,
  loading,
}: {
  items: string[];
  /** Changes when the list is another one (the screen's, or an answer's): it starts over at the left. */
  listKey: string;
  onPick: (text: string) => void;
  disabled?: boolean;
  /** Written by the assistant for its last answer (marked with a sparkle). */
  fromAnswer?: boolean;
  /** The assistant is writing the next questions. */
  loading?: boolean;
}) {
  const strip = useHorizontalScroll<HTMLDivElement>();
  const reduce = useReducedMotion();
  const { ref, measure } = strip;
  useEffect(() => {
    ref.current?.scrollTo({ left: 0 });
    measure();
  }, [listKey, ref, measure]);
  const mask = edgeMask(strip.start, strip.end);

  return (
    <div className="relative -mx-4" aria-busy={loading || undefined}>
      <div
        ref={ref}
        className="flex gap-2 overflow-x-auto px-4 pb-1 select-none [scrollbar-width:none] data-dragging:cursor-grabbing data-dragging:*:pointer-events-none"
        style={mask ? { maskImage: mask, WebkitMaskImage: mask } : undefined}
        role="list"
        aria-label={fromAnswer ? "Sugestões para continuar" : "Sugestões"}
      >
        {/* Outside the presence: it goes the moment the questions arrive. */}
        {loading && (
          <span
            role="listitem"
            className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-full border border-dashed border-primary/40 px-3 text-xs text-muted-foreground animate-in fade-in-0 zoom-in-95 duration-200 motion-reduce:animate-none"
          >
            <Spinner className="text-primary" /> Pensando em sugestões…
          </span>
        )}
        <AnimatePresence initial={false} mode="popLayout">
          {items.map((text, index) => (
            <motion.div
              key={`${listKey}:${text}`}
              role="listitem"
              layout={!reduce}
              initial={reduce ? false : { opacity: 0, y: 6 }}
              animate={{ opacity: loading ? 0.5 : 1, y: 0 }}
              exit={reduce ? undefined : { opacity: 0, y: -6 }}
              transition={{ duration: 0.22, delay: reduce ? 0 : index * 0.05 }}
              className="shrink-0"
            >
              <Button
                variant="outline"
                size="sm"
                className="rounded-full font-normal"
                disabled={disabled}
                onClick={() => onPick(text)}
              >
                {fromAnswer && <Sparkles data-icon="inline-start" className="text-primary" />}
                {text}
              </Button>
            </motion.div>
          ))}
        </AnimatePresence>
      </div>
      {/* Mice and trackpads (touch swipes): more on each side. */}
      {strip.start && (
        <Button
          variant="outline"
          size="icon-xs"
          aria-label="Ver as sugestões anteriores"
          className="absolute inset-y-0 left-2 my-auto hidden rounded-full bg-background shadow-sm [@media(pointer:fine)]:inline-flex"
          onClick={() => strip.scrollBy(-1)}
        >
          <ChevronLeft />
        </Button>
      )}
      {strip.end && (
        <Button
          variant="outline"
          size="icon-xs"
          aria-label="Ver mais sugestões"
          className="absolute inset-y-0 right-2 my-auto hidden rounded-full bg-background shadow-sm [@media(pointer:fine)]:inline-flex"
          onClick={() => strip.scrollBy(1)}
        >
          <ChevronRight />
        </Button>
      )}
    </div>
  );
}
