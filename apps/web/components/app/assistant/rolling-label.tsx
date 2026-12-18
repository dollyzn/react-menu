"use client";

import { useCallback, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react-sync";
import { cn } from "@/lib/utils";

const EASE = [0.16, 1, 0.3, 1] as const;

/**
 * A short label that rolls when it changes: the old text goes up and out
 * blurring, the new one comes up from below, and the width eases to the new
 * text's (the button around it grows or shrinks smoothly, no jump).
 * Decorative: the control's `aria-label` says it. Reduced motion swaps it.
 */
export function RollingLabel({ text, className }: { text: string; className?: string }) {
  const reduce = useReducedMotion();
  const [width, setWidth] = useState<number>();
  // An invisible copy of the text is measured; it follows the font and the text.
  const measure = useCallback((node: HTMLSpanElement | null) => {
    if (!node) return;
    const observer = new ResizeObserver(() => setWidth(node.offsetWidth));
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  return (
    <motion.span
      aria-hidden
      className={cn("relative inline-flex items-center overflow-hidden py-0.5", className)}
      initial={false}
      animate={width === undefined ? undefined : { width }}
      transition={reduce ? { duration: 0 } : { type: "spring", stiffness: 380, damping: 34 }}
    >
      <span ref={measure} className="invisible absolute whitespace-nowrap">
        {text}
      </span>
      <AnimatePresence mode="popLayout" initial={false}>
        <motion.span
          key={text}
          className="whitespace-nowrap"
          initial={reduce ? { opacity: 0 } : { opacity: 0, y: "80%", filter: "blur(4px)" }}
          animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
          exit={reduce ? { opacity: 0 } : { opacity: 0, y: "-80%", filter: "blur(4px)" }}
          transition={{ duration: reduce ? 0 : 0.32, ease: EASE }}
        >
          {text}
        </motion.span>
      </AnimatePresence>
    </motion.span>
  );
}
