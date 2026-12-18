"use client";

import { useSyncExternalStore } from "react";
import { motion, useReducedMotion } from "motion/react-sync";
import { RobotHead } from "robot-heads";
import type { PipoMood } from "@/lib/pipo";

type Palette = { color: string; trimColor: string; screenColor: string };

/** Before hydration (nothing is drawn on the server: the canvas paints in an effect). */
const FALLBACK: Palette = { color: "#c2661f", trimColor: "#e3b48f", screenColor: "#fff6ec" };
const SCREEN = "#fff6ec";

let probe: CanvasRenderingContext2D | null | undefined;
/** Read once, then again only when the theme changes (React asks for it on every render). */
let current: Palette | null = null;

/**
 * The shell in the theme's `--primary`. robot-heads reads only hex and
 * rgb(), and the tokens are oklch: a 1×1 canvas turns any CSS color into
 * its sRGB pixel. The trim is the same color halfway to white.
 */
function computePalette(): Palette {
  const raw = getComputedStyle(document.documentElement).getPropertyValue("--primary").trim();
  probe ??= document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  let palette = FALLBACK;
  if (probe && raw) {
    probe.clearRect(0, 0, 1, 1);
    probe.fillStyle = "#000";
    probe.fillStyle = raw;
    probe.fillRect(0, 0, 1, 1);
    const [r, g, b] = probe.getImageData(0, 0, 1, 1).data;
    const mix = (value: number) => Math.round(value + (255 - value) * 0.5);
    palette = { color: `rgb(${r}, ${g}, ${b})`, trimColor: `rgb(${mix(r)}, ${mix(g)}, ${mix(b)})`, screenColor: SCREEN };
  }
  return palette;
}

const readPalette = () => (current ??= computePalette());

const hex = (rgb: string) =>
  rgb.startsWith("#")
    ? rgb
    : `#${(rgb.match(/\d+/g) ?? []).slice(0, 3).map((value) => Number(value).toString(16).padStart(2, "0")).join("")}`;

/** Pipo's colors as hex (canvas-confetti reads only hex), for his parties. */
export function pipoPartyColors() {
  const palette = readPalette();
  return [hex(palette.color), hex(palette.trimColor), "#ffd166", "#ffffff"];
}

/** The theme lives in `<html>`'s class and style: a change there may change `--primary`. */
function subscribe(onChange: () => void) {
  const observer = new MutationObserver(() => {
    const next = computePalette();
    if (current && next.color === current.color) return;
    current = next;
    onChange();
  });
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class", "style", "data-theme"] });
  return () => observer.disconnect();
}

/**
 * Pipo, the store assistant: robot-heads' TV head (2D canvas) in the
 * store's colors, its face following the chat (`mood`). Decorative: the
 * name and what it is doing are in the text around it. Reduced motion draws
 * the still pose (the library reads the media query itself).
 */
export function PipoAvatar({
  mood = "idle",
  size,
  paused = false,
  interactive = true,
  floorShadow = size >= 48,
  className,
}: {
  mood?: PipoMood;
  size: number;
  /** Hold the still pose (the sheet is closed: no frames for nobody). */
  paused?: boolean;
  /** Follow the pointer and hop on a click. */
  interactive?: boolean;
  floorShadow?: boolean;
  className?: string;
}) {
  const palette = useSyncExternalStore(subscribe, readPalette, () => FALLBACK);
  return (
    <RobotHead
      state={mood}
      size={size}
      {...palette}
      paused={paused}
      interactive={interactive}
      // The antenna stays at every size (the library's default): in the
      // header he is the stage's drawing scaled down, and dropping it would
      // make the head jump as he lands.
      floorShadow={floorShadow}
      aria-hidden
      className={className}
    />
  );
}

/** Pipo's size on the empty chat's stage; in the header he is the same drawing, scaled down. */
export const PIPO_STAGE = 112;
/** The header's spot (the panel's slot opens to `w-10`/`h-10`: keep them equal). */
export const PIPO_CORNER = 40;
/** The same spring as a shared logo flying to its header (soft, no bounce to speak of). */
const FLIGHT = { type: "spring" as const, stiffness: 200, damping: 30 };

/**
 * Pipo where the conversation puts him: big on the empty chat's stage, small
 * in the header's corner once it starts. Both are one shared element
 * (`layoutId`), so he flies from one to the other, and back on "Nova
 * conversa". Always drawn at the stage's size and scaled with CSS: the
 * flight is a transform of a crisp drawing (no canvas resized per frame,
 * nothing blurred while it shrinks or grows).
 */
export function PipoFigure({
  size,
  mood,
  paused,
  interactive = false,
}: {
  size: number;
  mood: PipoMood;
  paused?: boolean;
  interactive?: boolean;
}) {
  const reduce = useReducedMotion();
  return (
    <motion.div
      layoutId="assistant-pipo"
      transition={reduce ? { duration: 0 } : FLIGHT}
      // Only the stage/corner switch flies him: re-renders (the sheet
      // opening or sliding, his mood) never re-measure him.
      layoutDependency={size}
      className="relative shrink-0"
      style={{ width: size, height: size }}
    >
      <div className="origin-top-left" style={{ width: PIPO_STAGE, height: PIPO_STAGE, transform: `scale(${size / PIPO_STAGE})` }}>
        <PipoAvatar mood={mood} size={PIPO_STAGE} paused={paused} interactive={interactive} floorShadow={size >= 48} />
      </div>
    </motion.div>
  );
}
