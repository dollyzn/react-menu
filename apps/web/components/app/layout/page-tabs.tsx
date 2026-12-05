"use client";

import type { ComponentType } from "react";
import { Tabs as TabsPrimitive } from "@base-ui/react/tabs";
import { TabsList, TabsTrigger } from "@/components/ui/tabs";

/** A page's tab, its value in the URL (`?aba=`). */
export type PageTab = { value: string; label: string; icon: ComponentType<{ className?: string }> };

/** A page tab's content: fades in and slides from the side of the tab picked. */
export const PAGE_TAB_PANEL =
  "text-base animate-in fade-in-0 duration-300 ease-out data-[activation-direction=right]:slide-in-from-right-4 data-[activation-direction=left]:slide-in-from-left-4 motion-reduce:animate-none";

/**
 * The tab strip of a page with tabs (the store, a partner, Pipo's admin),
 * inside a `Tabs`: underlined labels with their icon (hidden on phones) and
 * one bar that slides to the active tab.
 */
export function PageTabsList({ tabs }: { tabs: readonly PageTab[] }) {
  return (
    // Scrolls sideways on narrow phones instead of squeezing the labels.
    <div className="-mx-4 overflow-x-auto px-4 [scrollbar-width:none] md:mx-0 md:px-0">
      <TabsList variant="line" className="relative w-max min-w-full justify-start border-b">
        {tabs.map(({ value, label, icon: Icon }) => (
          <TabsTrigger
            key={value}
            value={value}
            className="flex-none px-3 transition-colors after:hidden data-active:text-primary dark:data-active:text-primary"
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
