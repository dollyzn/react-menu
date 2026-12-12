"use client";

import { useRef, useState } from "react";
import { Pause, Play } from "lucide-react";
import { cn } from "@/lib/utils";

const SPEEDS = [1, 1.5, 2] as const;

const clock = (seconds: number) => {
  if (!Number.isFinite(seconds)) return "0:00";
  const whole = Math.max(0, Math.round(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
};

/**
 * A customer's voice note, like WhatsApp plays it: play/pause, a bar to
 * jump around, the time and the speed (1×, 1,5×, 2×). The transcript goes
 * under it: it isn't always right, so the team can listen.
 */
export function AudioPlayer({ src }: { src: string }) {
  const audio = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const [current, setCurrent] = useState(0);
  const [duration, setDuration] = useState(0);
  const [speed, setSpeed] = useState<(typeof SPEEDS)[number]>(1);
  const [failed, setFailed] = useState(false);

  const toggle = () => {
    const element = audio.current;
    if (!element) return;
    if (element.paused) void element.play().catch(() => setFailed(true));
    else element.pause();
  };

  return (
    <div className="flex w-64 max-w-full items-center gap-2.5 py-1">
      <audio
        ref={audio}
        src={src}
        preload="metadata"
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => {
          setPlaying(false);
          setCurrent(0);
        }}
        onTimeUpdate={(event) => setCurrent(event.currentTarget.currentTime)}
        onLoadedMetadata={(event) => setDuration(event.currentTarget.duration)}
        onDurationChange={(event) => setDuration(event.currentTarget.duration)}
        onError={() => setFailed(true)}
      />
      <button
        type="button"
        onClick={toggle}
        disabled={failed}
        aria-label={playing ? "Pausar áudio" : "Ouvir áudio"}
        className="flex size-9 shrink-0 items-center justify-center rounded-full bg-[#008069] text-white transition-transform hover:scale-105 focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none active:scale-95 disabled:opacity-50 dark:bg-[#00a884]"
      >
        {playing ? <Pause className="size-4 fill-current" /> : <Play className="ml-0.5 size-4 fill-current" />}
      </button>
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <input
          type="range"
          min={0}
          max={duration || 0}
          step={0.1}
          value={current}
          disabled={failed || !duration}
          aria-label="Posição do áudio"
          aria-valuetext={`${clock(current)} de ${clock(duration)}`}
          onChange={(event) => {
            const element = audio.current;
            if (!element) return;
            element.currentTime = Number(event.target.value);
            setCurrent(element.currentTime);
          }}
          className="h-1 w-full cursor-pointer accent-[#008069] dark:accent-[#00a884]"
        />
        <span className="flex items-center justify-between text-[0.68rem] text-black/50 tabular-nums dark:text-white/60">
          <span>{failed ? "Não deu para tocar" : clock(playing || current ? current : duration)}</span>
          <button
            type="button"
            onClick={() => {
              const next = SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length];
              setSpeed(next);
              if (audio.current) audio.current.playbackRate = next;
            }}
            aria-label={`Velocidade ${String(speed).replace(".", ",")}×; trocar`}
            className={cn(
              "rounded-full px-1.5 py-px font-semibold transition-colors hover:bg-black/10 dark:hover:bg-white/10",
              speed !== 1 && "bg-[#008069] text-white dark:bg-[#00a884]"
            )}
          >
            {String(speed).replace(".", ",")}×
          </button>
        </span>
      </div>
    </div>
  );
}
