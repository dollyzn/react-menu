"use client";

import { useEffect, useEffectEvent, useRef, useState } from "react";
import { useParams } from "next/navigation";
import { createPortal } from "react-dom";
import { Check, ImageDown, Share2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useHydrated } from "@/hooks/use-hydrated";
import { ASSISTANT_NAME } from "@/lib/pipo";
import { useAppSelector } from "@/redux/hooks";
import { PipoAvatar } from "./pipo-avatar";

/** How the image leaves: the clipboard (desktop), the share sheet (phones), or a file. */
type Way = "copy" | "share" | "download";

function wayOut(): Way {
  const file = new File([], "pipo.png", { type: "image/png" });
  if (window.matchMedia("(pointer: coarse)").matches && navigator.canShare?.({ files: [file] })) return "share";
  if (typeof ClipboardItem !== "undefined" && typeof navigator.clipboard?.write === "function") return "copy";
  return "download";
}

const when = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short" });
const fileName = () => `pipo-${new Date().toISOString().slice(0, 16).replace(/[-:T]/g, "")}.png`;

/** Two frames and a beat: Pipo's canvas draws itself, the webfonts are in. */
const settled = () =>
  Promise.all([
    document.fonts.ready,
    new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve, 120)))),
  ]);

/**
 * The card that becomes the image, off screen: the store's color with
 * Pipo's face, the question, a copy of the answer (its text and cards; the
 * steps and buttons stay out, `data-share-skip`) and when it was answered.
 */
function ShareCard({
  question,
  source,
  onReady,
}: {
  question?: string;
  source: HTMLElement;
  onReady: (card: HTMLElement) => void;
}) {
  const { store } = useParams<{ store?: string }>();
  const storeName = useAppSelector((state) => state.auth.user?.stores.find((item) => item.id === store)?.name);
  const card = useRef<HTMLDivElement>(null);
  const slot = useRef<HTMLDivElement>(null);
  const [now] = useState(() => when.format(new Date()));
  const ready = useEffectEvent(onReady);

  useEffect(() => {
    if (!slot.current || !card.current) return;
    const copy = source.cloneNode(true) as HTMLElement;
    for (const node of copy.querySelectorAll("[data-share-skip]")) node.remove();
    slot.current.replaceChildren(copy);
    const node = card.current;
    let cancelled = false;
    void settled().then(() => !cancelled && ready(node));
    return () => {
      cancelled = true;
    };
  }, [source]);

  return (
    // Off screen and out of the page for assistive tech: only the image matters.
    <div aria-hidden inert className="pointer-events-none fixed top-0 -left-[10000px]">
      <div ref={card} className="flex w-[480px] flex-col overflow-hidden rounded-2xl border bg-background text-foreground">
        <div className="flex items-center gap-3 bg-primary px-5 py-3 text-primary-foreground">
          <span className="flex size-11 items-center justify-center rounded-xl bg-primary-foreground/15">
            <PipoAvatar mood="happy" size={40} paused interactive={false} floorShadow={false} />
          </span>
          <span className="flex min-w-0 flex-col">
            <span className="font-heading text-base leading-tight font-semibold">{ASSISTANT_NAME}</span>
            {storeName && <span className="truncate text-xs opacity-80">{storeName}</span>}
          </span>
        </div>
        <div className="flex flex-col gap-4 p-5">
          {question && (
            <p className="max-w-[85%] self-end rounded-2xl bg-muted px-3.5 py-2 text-sm whitespace-pre-wrap">{question}</p>
          )}
          <div ref={slot} className="min-w-0" />
        </div>
        <div className="flex justify-between border-t px-5 py-2.5 text-xs text-muted-foreground">
          <span>{now}</span>
          <span>Respondido pelo {ASSISTANT_NAME}</span>
        </div>
      </div>
    </div>
  );
}

/**
 * "Copiar como imagem" on an answer: a PNG of the question and the answer
 * in the store's colors, for the team's WhatsApp group. Copied on desktop
 * (the clipboard is written in the click itself, as Safari asks), shared
 * through the system's sheet on phones, downloaded where neither works.
 */
export function ShareAnswerButton({ question, source }: { question?: string; source: () => HTMLElement | null }) {
  const [job, setJob] = useState<{ node: HTMLElement; resolve: (blob: Blob) => void; reject: (error: unknown) => void } | null>(null);
  const [done, setDone] = useState(false);
  // Phones share it (the system's sheet), the rest copy it; the server renders "copy".
  const touch = useHydrated() && window.matchMedia("(pointer: coarse)").matches;
  const label = touch ? "Compartilhar como imagem" : "Copiar como imagem";

  useEffect(() => {
    if (!done) return;
    const timer = setTimeout(() => setDone(false), 2000);
    return () => clearTimeout(timer);
  }, [done]);

  const onReady = async (card: HTMLElement) => {
    if (!job) return;
    try {
      const { snapdom } = await import("@zumer/snapdom");
      const background = getComputedStyle(document.body).backgroundColor;
      job.resolve(await snapdom.toBlob(card, { format: "png", scale: 2, backgroundColor: background }));
    } catch (error) {
      job.reject(error);
    } finally {
      setJob(null);
    }
  };

  const start = () => {
    const node = source();
    if (!node || job) return;
    const how = wayOut();
    const blob = new Promise<Blob>((resolve, reject) => setJob({ node, resolve, reject }));
    const out =
      how === "copy"
        ? // In the click: Safari only lets a page write the clipboard during the gesture.
          navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]).then(() => {
            toast.success("Imagem copiada. É só colar na conversa.");
          })
        : blob.then(async (image) => {
            const file = new File([image], fileName(), { type: "image/png" });
            if (how === "share") {
              await navigator.share({ files: [file] });
              return;
            }
            const url = URL.createObjectURL(file);
            const link = Object.assign(document.createElement("a"), { href: url, download: file.name });
            link.click();
            setTimeout(() => URL.revokeObjectURL(url), 1000);
            toast.success("Imagem baixada.");
          });
    out.then(
      () => setDone(true),
      (error: unknown) => {
        // Closing the share sheet is not a failure.
        if (error instanceof DOMException && error.name === "AbortError") return;
        toast.error("Não foi possível gerar a imagem.");
      }
    );
  };

  return (
    <>
      <Tooltip>
        <TooltipTrigger
          render={<Button variant="ghost" size="icon-sm" aria-label={label} disabled={job !== null} onClick={start} />}
        >
          {job ? <Spinner /> : done ? <Check /> : touch ? <Share2 /> : <ImageDown />}
        </TooltipTrigger>
        <TooltipContent>{done ? "Pronto!" : label}</TooltipContent>
      </Tooltip>
      {job && createPortal(<ShareCard question={question} source={job.node} onReady={onReady} />, document.body)}
    </>
  );
}
