"use client";

import { useEffect, useState, type ComponentType, type PointerEvent } from "react";
import { Tabs as TabsPrimitive } from "@base-ui/react/tabs";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useHorizontalScroll } from "@/hooks/use-horizontal-scroll";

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

/** How much of the next tab stays in view past the one picked: there is more that way. */
const PEEK = 48;
/** The edges fade over this much while there are tabs out of view on that side. */
const FADE = 24;

/** Scrolls the strip just enough for `tab` to show whole, with a piece of its neighbor. */
function reveal(strip: HTMLElement, tab: HTMLElement, smooth: boolean) {
  const bounds = strip.getBoundingClientRect();
  const place = tab.getBoundingClientRect();
  const left = place.left - bounds.left;
  const right = place.right - bounds.right;
  const delta = left < PEEK ? left - PEEK : right > -PEEK ? right + PEEK : 0;
  if (delta !== 0) strip.scrollBy({ left: delta, behavior: smooth ? "smooth" : "auto" });
}

/**
 * The tab strip of a page with tabs (the store, a partner, promotions, Pipo's
 * admin), inside a `Tabs`: underlined labels with their icon (hidden on
 * phones) and one bar that slides to the active tab. With a mouse, a pill
 * follows the pointer from tab to tab (fades in under the first, slides to
 * the next, fades out when the pointer leaves the strip). When the tabs don't
 * fit (phones, narrow windows), the strip scrolls to the tab picked (from
 * the URL too) leaving a piece of the next in view, takes the mouse wheel
 * and a drag, and fades at the edges that have more.
 */
export function PageTabsList({ tabs }: { tabs: readonly PageTab[] }) {
  const reduceMotion = useReducedMotion();
  // The hovered tab's place in the strip; null when the pointer is outside.
  const [hovered, setHovered] = useState<{ left: number; width: number } | null>(null);
  const { ref: stripRef, start, end } = useHorizontalScroll<HTMLDivElement>();

  // The active tab in view: at once when the page opens, gliding when picked.
  useEffect(() => {
    const element = stripRef.current;
    if (!element) return;
    const active = () => element.querySelector<HTMLElement>('[role="tab"][data-active]');
    const first = active();
    if (first) reveal(element, first, false);
    const observer = new MutationObserver(() => {
      const tab = active();
      if (tab) reveal(element, tab, !reduceMotion);
    });
    observer.observe(element, { subtree: true, attributes: true, attributeFilter: ["data-active"] });
    return () => observer.disconnect();
  }, [stripRef, reduceMotion]);

  const fade =
    start || end
      ? `linear-gradient(to right, ${start ? `transparent, #000 ${FADE}px` : "#000"}, ${
          end ? `#000 calc(100% - ${FADE}px), transparent` : "#000"
        })`
      : undefined;

  const follow = (event: PointerEvent<HTMLElement>) => {
    // Touch has no hover: a tap would leave the pill behind.
    if (event.pointerType !== "mouse") return;
    const { offsetLeft: left, offsetWidth: width } = event.currentTarget;
    setHovered((last) => (last?.left === left && last.width === width ? last : { left, width }));
  };

  return (
    // Scrolls sideways on narrow phones instead of squeezing the labels.
    <div
      ref={stripRef}
      className="-mx-4 overflow-x-auto overscroll-x-contain px-4 select-none [scrollbar-width:none] data-dragging:cursor-grabbing data-dragging:*:pointer-events-none md:mx-0 md:px-0"
      style={fade ? { maskImage: fade, WebkitMaskImage: fade } : undefined}
    >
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
