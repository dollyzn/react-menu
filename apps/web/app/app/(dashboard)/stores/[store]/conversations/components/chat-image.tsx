"use client";

import { type ComponentProps, useState } from "react";
import Image from "@/components/app/image";
import { cn } from "@/lib/utils";

/**
 * A photo of the conversation that comes in blurred and sharpens once loaded
 * (the menu's pages and the photos have no blurred preview from the API):
 * the background pulses meanwhile. Keyed by `src` where it changes in place.
 */
export function ChatImage({ alt, className, onLoad, ...props }: ComponentProps<typeof Image>) {
  const [loaded, setLoaded] = useState(false);
  return (
    <Image
      {...props}
      alt={alt}
      onLoad={(event) => {
        setLoaded(true);
        onLoad?.(event);
      }}
      className={cn(
        "bg-black/5 transition-[filter,opacity,scale] duration-500 ease-out motion-reduce:transition-none dark:bg-white/5",
        loaded ? "opacity-100 blur-none" : "animate-pulse opacity-70 blur-lg motion-reduce:animate-none",
        className
      )}
    />
  );
}
