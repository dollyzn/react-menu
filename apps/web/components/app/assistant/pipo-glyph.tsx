import { cn } from "@/lib/utils";

/**
 * Pipo as an icon, for the header's button: his TV head in the lucide
 * stroke (it sits with the other header icons), alive in CSS only. He
 * blinks now and then, shakes his antenna when the pointer comes over the
 * button (`group/pipo`), and while an answer is on its way his eyes dart
 * and the antenna's light pulses; an answer that came while the sheet was
 * closed lights it for good. Reduced motion keeps him still.
 */
export function PipoGlyph({ busy = false, unseen = false, className }: { busy?: boolean; unseen?: boolean; className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
      className={cn("overflow-visible", className)}
    >
      <g className="origin-[12px_8px] group-hover/pipo:animate-pipo-wiggle motion-reduce:animate-none!">
        <path d="M12 8V5" />
        <circle
          cx={12}
          cy={3.25}
          r={1.5}
          className={cn(
            "transition-[fill] duration-300",
            busy ? "fill-current animate-pipo-glow motion-reduce:animate-none" : unseen ? "fill-current" : "fill-transparent"
          )}
        />
      </g>
      <rect x={3.5} y={8} width={17} height={12.5} rx={3.5} />
      <path d="M1.5 12.5v3.5M22.5 12.5v3.5" />
      <g className={cn(busy && "animate-pipo-dart motion-reduce:animate-none")}>
        {[9, 15].map((cx) => (
          <rect
            key={cx}
            x={cx - 1}
            y={12.25}
            width={2}
            height={3}
            rx={1}
            fill="currentColor"
            stroke="none"
            className="origin-center animate-pipo-blink [transform-box:fill-box] motion-reduce:animate-none"
          />
        ))}
      </g>
    </svg>
  );
}
