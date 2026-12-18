"use client";

import { useEffect, useState } from "react";
import { motion, useReducedMotion } from "motion/react-sync";
import { QRCodeSVG } from "qrcode.react";
import { Check } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

/** The setup dialog's pieces: its steps, the QR code and the code's countdown. */

export type Step = "scan" | "verify" | "codes";
export const STEPS: { id: Step; label: string }[] = [
  { id: "scan", label: "Escanear" },
  { id: "verify", label: "Confirmar" },
  { id: "codes", label: "Guardar códigos" },
];
export const APPS = ["Google Authenticator", "Microsoft Authenticator", "1Password", "Authy"];
const PERIOD = 30;

/** "ABCD EFGH IJKL…" (easier to type into an app by hand). */
export const grouped = (secret: string) => secret.match(/.{1,4}/g)?.join(" ") ?? secret;

/** Seconds left of the current 30-second code, ticking. */
export function usePeriodLeft(active: boolean) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [active]);
  return PERIOD - (Math.floor(now / 1000) % PERIOD);
}

/** Numbered steps joined by a line that fills as they're done. */
export function Stepper({ current }: { current: number }) {
  return (
    <ol className="mt-4 flex items-start" aria-label="Etapas">
      {STEPS.map((step, index) => {
        const done = index < current;
        const active = index === current;
        return (
          <li key={step.id} aria-current={active ? "step" : undefined} className="relative flex flex-1 flex-col items-center gap-1.5">
            {index > 0 && (
              <span className="absolute top-3.5 right-1/2 left-[-50%] h-0.5 -translate-y-1/2 overflow-hidden rounded-full bg-muted" aria-hidden>
                <motion.span
                  className="block h-full bg-primary"
                  initial={false}
                  animate={{ width: index <= current ? "100%" : "0%" }}
                  transition={{ duration: 0.35, ease: "easeOut" }}
                />
              </span>
            )}
            <motion.span
              initial={false}
              animate={{ scale: active ? 1.08 : 1 }}
              className={cn(
                "relative z-10 flex size-7 items-center justify-center rounded-full border-2 text-xs font-semibold transition-colors",
                done && "border-primary bg-primary text-primary-foreground",
                active && "border-primary bg-background text-primary ring-4 ring-primary/15",
                !done && !active && "border-muted bg-background text-muted-foreground"
              )}
            >
              {done ? <Check className="size-3.5" aria-hidden /> : index + 1}
            </motion.span>
            <span className={cn("text-xs font-medium", active || done ? "text-foreground" : "text-muted-foreground")}>
              {step.label}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

/**
 * The QR on white with viewfinder corners around it that breathe gently.
 * Nothing moves over the code itself: it must stay easy for a camera to read.
 */
export function QrFrame({ uri }: { uri: string | null }) {
  const reduceMotion = useReducedMotion();
  const corners = [
    "top-0 left-0 border-t-[3px] border-l-[3px] rounded-tl-xl",
    "top-0 right-0 border-t-[3px] border-r-[3px] rounded-tr-xl",
    "bottom-0 left-0 border-b-[3px] border-l-[3px] rounded-bl-xl",
    "bottom-0 right-0 border-b-[3px] border-r-[3px] rounded-br-xl",
  ];
  return (
    <div className="relative mx-auto w-fit p-2.5">
      <motion.span
        aria-hidden
        className="absolute inset-0"
        animate={reduceMotion || !uri ? undefined : { scale: [1, 1.04, 1], opacity: [1, 0.7, 1] }}
        transition={{ duration: 2.4, repeat: Infinity, ease: "easeInOut" }}
      >
        {corners.map((corner) => (
          <span key={corner} className={cn("absolute size-6 border-primary", corner)} />
        ))}
      </motion.span>
      <div className="rounded-xl bg-white p-3 shadow-sm ring-1 ring-black/5">
        {uri ? (
          <QRCodeSVG value={uri} size={168} marginSize={0} title="QR code do app autenticador" />
        ) : (
          <Skeleton className="size-[168px] rounded-lg" />
        )}
      </div>
    </div>
  );
}

/** Seconds left of the app's current code, as a small ring. */
export function PeriodRing({ left }: { left: number }) {
  const radius = 9;
  const circumference = 2 * Math.PI * radius;
  return (
    <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground tabular-nums">
      <svg viewBox="0 0 24 24" className="size-5 -rotate-90" aria-hidden>
        <circle cx="12" cy="12" r={radius} className="fill-none stroke-muted" strokeWidth="3" />
        <circle
          cx="12"
          cy="12"
          r={radius}
          className={cn("fill-none transition-[stroke-dashoffset] duration-1000 ease-linear", left <= 5 ? "stroke-warning" : "stroke-primary")}
          strokeWidth="3"
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={circumference * (1 - left / PERIOD)}
        />
      </svg>
      Novo código em {left}s
    </span>
  );
}
