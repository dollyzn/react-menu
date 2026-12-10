"use client";

import { useState, type ComponentType, type PointerEvent } from "react";
import { Tabs as TabsPrimitive } from "@base-ui/react/tabs";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { TabsList, TabsTrigger } from "@/components/ui/tabs";

/** A page's tab, its value in the URL (`?aba=`). */
export type PageTab = { value: string; label: string; icon: ComponentType<{ className?: string }> };

/**
 * A page tab's content: comes in from 60% opacity and slides a little from
 * the side of the tab picked. Base UI hides the old tab at once, so starting
 * from 0 left a blank frame between the two (the screen seemed to blink).
 */
export const PAGE_TAB_PANEL =
  "text-base animate-in fade-in-60 duration-200 ease-out data-[activation-direction=right]:slide-in-from-right-2 data-[activation-direction=left]:slide-in-from-left-2 motion-reduce:animate-none";

const HOVER_SPRING = { type: "spring", stiffness: 500, damping: 40 } as const;

/**
 * The tab strip of a page with tabs (the store, a partner, promotions, Pipo's
 * admin), inside a `Tabs`: underlined labels with their icon (hidden on
 * phones) and one bar that slides to the active tab. With a mouse, a pill
 * follows the pointer from tab to tab (fades in under the first, slides to
 * the next, fades out when the pointer leaves the strip).
 */
export function PageTabsList({ tabs }: { tabs: readonly PageTab[] }) {
  const reduceMotion = useReducedMotion();
  // The hovered tab's place in the strip; null when the pointer is outside.
  const [hovered, setHovered] = useState<{ left: number; width: number } | null>(null);

  const follow = (event: PointerEvent<HTMLElement>) => {
    // Touch has no hover: a tap would leave the pill behind.
    if (event.pointerType !== "mouse") return;
    const { offsetLeft: left, offsetWidth: width } = event.currentTarget;
    setHovered((last) => (last?.left === left && last.width === width ? last : { left, width }));
  };

  return (
    // Scrolls sideways on narrow phones instead of squeezing the labels.
    <div className="-mx-4 overflow-x-auto px-4 [scrollbar-width:none] md:mx-0 md:px-0">
      <TabsList
        variant="line"
        className="relative w-max min-w-full justify-start border-b"
        onPointerLeave={() => setHovered(null)}
      >
        <AnimatePresence>
          {hovered ? (
            <motion.span
              key="hover"
              aria-hidden
              className="pointer-events-none absolute inset-y-0.5 left-0 rounded-md bg-muted"
              initial={{ opacity: 0, x: hovered.left, width: hovered.width }}
              animate={{ opacity: 1, x: hovered.left, width: hovered.width }}
              exit={{ opacity: 0 }}
              transition={reduceMotion ? { duration: 0 } : HOVER_SPRING}
            />
          ) : null}
        </AnimatePresence>
        {tabs.map(({ value, label, icon: Icon }) => (
          <TabsTrigger
            key={value}
            value={value}
            onPointerEnter={follow}
            className="z-10 flex-none px-3 transition-colors after:hidden data-active:text-primary dark:data-active:text-primary"
          >
            <Icon className="max-sm:hidden" />
            {label}
          </TabsTrigger>
        ))}
        <TabsPrimitive.Indicator className="absolute bottom-[-1px] left-0 h-0.5 w-(--active-tab-width) translate-x-(--active-tab-left) rounded-full bg-primary transition-[translate,width] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none" />
      </TabsList>
    </div>
  );
}
