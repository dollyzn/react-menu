"use client";

import { ExternalLink } from "lucide-react";
import Image from "@/components/app/image";
import { buttonVariants } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useLastValue } from "@/hooks/use-last-value";

export type ViewedImage = { src: string; title: string; description: string };

/** A photo from the conversation opened whole (the menu's picture, a customer's photo). */
export function ImageViewer({ image, onClose }: { image: ViewedImage | null; onClose: () => void }) {
  const shown = useLastValue(image);
  return (
    <Dialog open={Boolean(image)} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{shown?.title}</DialogTitle>
          <DialogDescription>{shown?.description}</DialogDescription>
        </DialogHeader>
        {shown && (
          <div className="flex min-h-0 justify-center overflow-auto rounded-lg bg-muted">
            <Image
              src={shown.src}
              alt={shown.title}
              width={1080}
              height={1440}
              unoptimized
              className="h-auto max-h-[72dvh] w-auto max-w-full"
              style={{ objectFit: "contain" }}
            />
          </div>
        )}
        {shown && (
          <a
            href={shown.src}
            target="_blank"
            rel="noopener noreferrer"
            className={buttonVariants({ variant: "outline", size: "sm", className: "self-end" })}
          >
            <ExternalLink /> Abrir em nova aba
          </a>
        )}
      </DialogContent>
    </Dialog>
  );
}
