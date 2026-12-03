"use client";

import { useEffect, useEffectEvent, useRef, useState } from "react";
import { useParams } from "next/navigation";
import { createPortal } from "react-dom";
import { format } from "date-fns";
import { Check, ImageDown, Share2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useHydrated } from "@/hooks/use-hydrated";
import { ASSISTANT_NAME } from "@/lib/pipo";
import { useAppSelector } from "@/redux/hooks";
import { PipoAvatar } from "./pipo-avatar";

/** How the image leaves: the share sheet (phones that share files), the clipboard, or a file. */
type Way = "copy" | "share" | "download";

function wayOut(): Way {
  const file = new File([], "pipo.png", { type: "image/png" });
  if (window.matchMedia("(pointer: coarse)").matches && navigator.canShare?.({ files: [file] })) return "share";
  if (typeof ClipboardItem !== "undefined" && typeof navigator.clipboard?.write === "function") return "copy";
  return "download";
}

const LABELS: Record<Way, string> = {
  copy: "Copiar como imagem",
  share: "Compartilhar como imagem",
  download: "Baixar como imagem",
};

const day = new Intl.DateTimeFormat("pt-BR", { day: "numeric", month: "long", year: "numeric" });
/** Local time, like the card (not UTC). */
const fileName = () => `pipo-${format(new Date(), "yyyyMMdd-HHmm")}.png`;

/** Two frames and a beat: Pipo's canvas draws itself, the webfonts are in. */
const settled = () =>
  Promise.all([
    document.fonts.ready,
    new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve, 120)))),
  ]);

/** The card's inner padding (px): the answer keeps its width in the sheet, charts included. */
const PAD = 20;

/**
 * The card that becomes the image, off screen: a frame in the store's
 * color with Pipo on a light tile, and a panel in the theme's colors (in
 * dark, the page's, so the answer's cards stand out) with the question and
 * a copy of the answer at its width in the sheet (its text and cards; the
 * steps and buttons stay out, `data-share-skip`).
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
  const [width] = useState(() => Math.round(source.getBoundingClientRect().width));
  const [today] = useState(() => day.format(new Date()));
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
      <div
        ref={card}
        className="flex flex-col gap-3 p-3 text-primary-foreground"
        style={{
          width: width + PAD * 2 + 24,
          background:
            "linear-gradient(150deg, color-mix(in oklab, var(--primary) 88%, white), var(--primary) 45%, color-mix(in oklab, var(--primary) 72%, black))",
        }}
      >
        <div className="flex items-center gap-3 px-2 pt-1">
          <span className="flex size-12 items-center justify-center rounded-2xl bg-white shadow-sm">
            <PipoAvatar mood="happy" size={40} paused interactive={false} floorShadow={false} />
          </span>
          <span className="flex min-w-0 flex-col">
            <span className="font-heading text-lg leading-tight font-semibold">{ASSISTANT_NAME}</span>
            {storeName && <span className="truncate text-sm opacity-85">{storeName}</span>}
          </span>
        </div>
        <div className="flex flex-col gap-4 rounded-2xl bg-card text-card-foreground shadow-lg dark:bg-background" style={{ padding: PAD }}>
          {question && (
            <p className="max-w-[85%] self-end rounded-2xl rounded-br-md bg-primary/10 px-3.5 py-2 text-sm whitespace-pre-wrap">
              {question}
            </p>
          )}
          <div ref={slot} style={{ width }} />
        </div>
        <div className="flex justify-between px-2 pb-1 text-xs opacity-85">
          <span>{today}</span>
          <span>Feito com o {ASSISTANT_NAME}</span>
        </div>
      </div>
    </div>
  );
}

type Job = { node: HTMLElement; resolve: (blob: Blob) => void; reject: (error: unknown) => void };

/**
 * "Copiar como imagem" on an answer: a PNG of the question and the answer
 * in the store's colors, for the team's WhatsApp group. Copied on desktop
 * (the clipboard is written in the click itself, as Safari asks), shared
 * through the system's sheet on phones, downloaded where neither works.
 * Sharing needs the tap to be recent: when making the image took too long,
 * it waits ready and the next tap shares it at once.
 */
export function ShareAnswerButton({ question, source }: { question?: string; source: () => HTMLElement | null }) {
  const [job, setJob] = useState<Job | null>(null);
  const [done, setDone] = useState(false);
  const [ready, setReady] = useState<File | null>(null);
  const hydrated = useHydrated();
  const way: Way = hydrated ? wayOut() : "copy";
  const label = ready ? "Compartilhar a imagem pronta" : LABELS[way];

  useEffect(() => {
    if (!done) return;
    const timer = setTimeout(() => setDone(false), 2000);
    return () => clearTimeout(timer);
  }, [done]);

  // Gone while the image was being made (another conversation): it fails, it doesn't hang.
  const pending = useRef<Job | null>(null);
  useEffect(() => {
    pending.current = job;
  }, [job]);
  useEffect(() => () => pending.current?.reject(new DOMException("Gone", "AbortError")), []);

  const onReady = async (card: HTMLElement) => {
    if (!job) return;
    try {
      const { snapdom } = await import("@zumer/snapdom");
      job.resolve(await snapdom.toBlob(card, { format: "png", scale: 2 }));
    } catch (error) {
      job.reject(error);
    } finally {
      setJob(null);
    }
  };

  const shareFile = (file: File) =>
    navigator.share({ files: [file] }).then(
      () => {
        setReady(null);
        setDone(true);
      },
      (error: unknown) => {
        if (error instanceof DOMException && error.name === "AbortError") return;
        // Too long after the tap: the next one shares it right away.
        if (error instanceof DOMException && error.name === "NotAllowedError") {
          setReady(file);
          toast.info("Imagem pronta. Toque de novo para compartilhar.");
          return;
        }
        toast.error("Não foi possível compartilhar a imagem.");
      }
    );

  const start = () => {
    if (ready) {
      void shareFile(ready);
      return;
    }
    const node = source();
    if (!node || job) return;
    const how = wayOut();
    const blob = new Promise<Blob>((resolve, reject) => setJob({ node, resolve, reject }));
    const failed = (error: unknown) => {
      if (error instanceof DOMException && error.name === "AbortError") return;
      toast.error("Não foi possível gerar a imagem.");
    };
    if (how === "copy") {
      // In the click: Safari only lets a page write the clipboard during the gesture.
      navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]).then(() => {
        setDone(true);
        toast.success("Imagem copiada. É só colar na conversa.");
      }, failed);
      return;
    }
    blob.then((image) => {
      const file = new File([image], fileName(), { type: "image/png" });
      if (how === "share") return shareFile(file);
      const url = URL.createObjectURL(file);
      Object.assign(document.createElement("a"), { href: url, download: file.name }).click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setDone(true);
      toast.success("Imagem baixada.");
    }, failed);
  };

  return (
    <>
      <Tooltip>
        <TooltipTrigger
          render={<Button variant="ghost" size="icon-sm" aria-label={label} disabled={job !== null} onClick={start} />}
        >
          {job ? <Spinner /> : done ? <Check /> : way === "share" ? <Share2 /> : <ImageDown />}
        </TooltipTrigger>
        <TooltipContent>{done ? "Pronto!" : label}</TooltipContent>
      </Tooltip>
      {job && createPortal(<ShareCard question={question} source={job.node} onReady={onReady} />, document.body)}
    </>
  );
}
