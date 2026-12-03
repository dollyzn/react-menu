"use client";

import type { PipoMood } from "@/lib/pipo";
import { PipoAvatar, PIPO_STAGE } from "./pipo-avatar";

/**
 * Pipo on the panel's 404 and error pages, in front of the faded code: he
 * searched and found nothing, something went wrong, or he dozes while the
 * internet is out. Follows the pointer; decorative (the page's text says it).
 */
export function PipoStatus({ mood }: { mood: PipoMood }) {
  return (
    <span className="relative">
      <PipoAvatar mood={mood} size={PIPO_STAGE} />
    </span>
  );
}
