"use client";

import { useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, ExternalLink } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useLastValue } from "@/hooks/use-last-value";
import { cn } from "@/lib/utils";
import { ChatImage } from "./chat-image";

type Picture = { src: string; title: string };

/** A photo opened whole; with `album` (the menu's pages), the others are a tap or an arrow away. */
export type ViewedImage = Picture & { description: string; album?: Picture[] };

/** A photo from the conversation opened whole (the menu's pages, a customer's photo). */
export function ImageViewer({ image, onClose }: { image: ViewedImage | null; onClose: () => void }) {
  const shown = useLastValue(image);
  const album = shown?.album ?? (shown ? [shown] : []);

  // Opened on the page tapped; then moved through with the arrows or the strip.
  const [index, setIndex] = useState(0);
  const [openedWith, setOpenedWith] = useState<ViewedImage | null>(null);
  if (image && image !== openedWith) {
    setOpenedWith(image);
    setIndex(Math.max(0, image.album?.findIndex((picture) => picture.src === image.src) ?? 0));
  }
  const current = album[Math.min(index, album.length - 1)];
  const many = album.length > 1;
  const go = (step: number) => setIndex((at) => (at + step + album.length) % album.length);

  // The strip follows the page on screen (scrolled itself: scrollIntoView would move the page too).
  const strip = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const thumb = strip.current?.children[index] as HTMLElement | undefined;
    if (!strip.current || !thumb) return;
    strip.current.scrollTo({
      left: thumb.offsetLeft - (strip.current.clientWidth - thumb.clientWidth) / 2,
      behavior: "smooth",
    });
  }, [index]);

  return (
    <Dialog open={Boolean(image)} onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        className="sm:max-w-3xl"
        onKeyDown={(event) => {
          if (!many) return;
          if (event.key === "ArrowRight") go(1);
          else if (event.key === "ArrowLeft") go(-1);
          else return;
          event.preventDefault();
        }}
      >
        <DialogHeader>
          <DialogTitle>{current?.title}</DialogTitle>
          <DialogDescription>{shown?.description}</DialogDescription>
        </DialogHeader>
        {current && (
          <div className="relative flex min-h-0 justify-center overflow-auto rounded-lg bg-muted">
            <ChatImage
              key={current.src}
              src={current.src}
              alt={current.title}
              width={1080}
              height={1920}
              unoptimized
              className="h-auto max-h-[64dvh] w-auto max-w-full"
              style={{ objectFit: "contain" }}
            />
            {many && (
              <>
                <Button
                  variant="secondary"
                  size="icon"
                  aria-label="Página anterior"
                  onClick={() => go(-1)}
                  className="absolute inset-y-0 left-2 my-auto rounded-full shadow-md"
                >
                  <ChevronLeft />
                </Button>
                <Button
                  variant="secondary"
                  size="icon"
                  aria-label="Próxima página"
                  onClick={() => go(1)}
                  className="absolute inset-y-0 right-2 my-auto rounded-full shadow-md"
                >
                  <ChevronRight />
                </Button>
              </>
            )}
          </div>
        )}
        {many && (
          <div ref={strip} role="group" aria-label="Páginas" className="flex gap-1.5 overflow-x-auto p-1">
            {album.map((picture, at) => (
              <button
                key={picture.src}
                type="button"
                onClick={() => setIndex(at)}
                aria-label={`Ver a página ${at + 1}`}
                aria-current={at === index ? "true" : undefined}
                className={cn(
                  "relative aspect-[9/16] w-12 shrink-0 overflow-hidden rounded-md ring-offset-2 ring-offset-background transition-opacity focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none",
                  at === index ? "ring-2 ring-primary" : "opacity-60 hover:opacity-100"
                )}
              >
                <ChatImage
                  src={picture.src}
                  alt=""
                  width={96}
                  height={170}
                  unoptimized
                  className="size-full object-cover object-top"
                />
              </button>
            ))}
          </div>
        )}
        {current && (
          <div className="flex items-center justify-end gap-2">
            <span className="sr-only" aria-live="polite">
              {many ? current.title : ""}
            </span>
            <a
              href={current.src}
              target="_blank"
              rel="noopener noreferrer"
              className={buttonVariants({ variant: "outline", size: "sm" })}
            >
              <ExternalLink /> Abrir em nova aba
            </a>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
