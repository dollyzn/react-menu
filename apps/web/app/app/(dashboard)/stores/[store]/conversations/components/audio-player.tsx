"use client";

import { useEffect, useRef, useState, type CSSProperties } from "react";
import { Download, Pause, Play } from "lucide-react";
import { cn } from "@/lib/utils";

const SPEEDS = [1, 1.5, 2] as const;
type Speed = (typeof SPEEDS)[number];

const clock = (seconds: number) => {
  if (!Number.isFinite(seconds)) return "0:00";
  const whole = Math.max(0, Math.floor(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
};

const speedLabel = (speed: Speed) => `${String(speed).replace(".", ",")}×`;

/** One voice note at a time, as on the phone: starting one pauses the other. */
let playingNow: HTMLAudioElement | null = null;

/**
 * A customer's voice note: play/pause, a bar to jump around, the time
 * ("0:04 / 0:12"), the speed (1×, 1,5×, 2×) and the file. The audio is
 * never in the page (`new Audio()`): extensions that put their own speed
 * controls on every <audio> don't cover ours. The transcript goes under
 * it: it isn't always right, so the team can listen. Keyed by its path
 * where it is used: another file starts a new player.
 */
export function AudioPlayer({ src }: { src: string }) {
  const audio = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const [current, setCurrent] = useState(0);
  const [duration, setDuration] = useState(0);
  const [speed, setSpeed] = useState<Speed>(1);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const element = new Audio();
    element.preload = "metadata";
    element.src = src;
    audio.current = element;
    // A recording may say Infinity until it is read to the end: jump there once to learn it.
    let probing = false;
    const length = () => {
      if (Number.isFinite(element.duration)) {
        setDuration(element.duration);
        if (probing) {
          probing = false;
          element.currentTime = 0;
        }
      } else if (!probing && element.readyState >= HTMLMediaElement.HAVE_METADATA) {
        probing = true;
        element.currentTime = Number.MAX_SAFE_INTEGER;
      }
    };
    const time = () => {
      if (!probing) setCurrent(element.currentTime);
    };
    const play = () => {
      if (playingNow && playingNow !== element) playingNow.pause();
      playingNow = element;
      setPlaying(true);
    };
    const pause = () => setPlaying(false);
    const ended = () => {
      setPlaying(false);
      element.currentTime = 0;
      setCurrent(0);
    };
    const error = () => setFailed(true);
    element.addEventListener("loadedmetadata", length);
    element.addEventListener("durationchange", length);
    element.addEventListener("timeupdate", time);
    element.addEventListener("play", play);
    element.addEventListener("pause", pause);
    element.addEventListener("ended", ended);
    element.addEventListener("error", error);
    return () => {
      element.pause();
      if (playingNow === element) playingNow = null;
      element.removeEventListener("loadedmetadata", length);
      element.removeEventListener("durationchange", length);
      element.removeEventListener("timeupdate", time);
      element.removeEventListener("play", play);
      element.removeEventListener("pause", pause);
      element.removeEventListener("ended", ended);
      element.removeEventListener("error", error);
      element.removeAttribute("src");
      element.load();
      audio.current = null;
    };
  }, [src]);

  const toggle = () => {
    const element = audio.current;
    if (!element) return;
    if (element.paused) {
      element.playbackRate = speed;
      // Paused before it started (another note began): not a broken file.
      void element.play().catch((error: unknown) => {
        if (!(error instanceof DOMException && error.name === "AbortError")) setFailed(true);
      });
    } else element.pause();
  };

  const changeSpeed = () => {
    const next = SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length];
    setSpeed(next);
    if (audio.current) audio.current.playbackRate = next;
  };

  const progress = duration ? Math.min(100, (current / duration) * 100) : 0;
  const control =
    "flex shrink-0 items-center justify-center rounded-full outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50";

  return (
    <div className="flex w-72 max-w-full flex-col gap-0.5 py-1">
      <div className="flex items-center gap-2.5">
        <button
          type="button"
          onClick={toggle}
          disabled={failed}
          aria-label={playing ? "Pausar áudio" : "Ouvir áudio"}
          className={cn(
            control,
            "size-9 bg-[#008069] text-white hover:bg-[#006e5a] active:scale-95 dark:bg-[#00a884] dark:hover:bg-[#06cf9c]"
          )}
        >
          {playing ? <Pause className="size-4 fill-current" /> : <Play className="ml-0.5 size-4 fill-current" />}
        </button>
        <input
          type="range"
          min={0}
          max={duration || 1}
          step={0.1}
          value={Math.min(current, duration || 1)}
          disabled={failed || !duration}
          aria-label="Posição do áudio"
          aria-valuetext={`${clock(current)} de ${clock(duration)}`}
          onChange={(event) => {
            const element = audio.current;
            if (!element) return;
            element.currentTime = Number(event.target.value);
            setCurrent(element.currentTime);
          }}
          style={{ "--seek": `${progress}%` } as CSSProperties}
          className="audio-seek min-w-0 flex-1"
        />
      </div>
      <div className="flex items-center gap-1 pl-[2.875rem] text-[0.7rem] text-black/55 tabular-nums dark:text-white/65">
        <span className="mr-auto">
          {failed
            ? "Não deu para tocar este áudio"
            : duration
              ? `${clock(current)} / ${clock(duration)}`
              : clock(current)}
        </span>
        <button
          type="button"
          onClick={changeSpeed}
          disabled={failed}
          aria-label={`Velocidade ${speedLabel(speed)}; trocar`}
          className={cn(
            control,
            "h-5 min-w-9 px-1.5 font-semibold",
            speed === 1
              ? "bg-black/10 hover:bg-black/15 dark:bg-white/15 dark:hover:bg-white/20"
              : "bg-[#008069] text-white dark:bg-[#00a884]"
          )}
        >
          {speedLabel(speed)}
        </button>
        {!failed && (
          <a
            href={src.startsWith("blob:") ? src : `${src}?download=1`}
            download
            // In another tab: an error (an expired session) never replaces the inbox.
            target="_blank"
            rel="noopener noreferrer"
            aria-label="Baixar áudio"
            title="Baixar áudio"
            className={cn(control, "size-6 hover:bg-black/10 dark:hover:bg-white/10")}
          >
            <Download className="size-3.5" aria-hidden />
          </a>
        )}
      </div>
    </div>
  );
}
