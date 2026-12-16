"use client";

import Link from "next/link";
import { BellOff, BellRing } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { usePush } from "@/contexts/push-provider";
import { cn } from "@/lib/utils";

/** This device's push, at hand; the rest in Configurações > Notificações. */
export function PushFooter({ onNavigate }: { onNavigate: () => void }) {
  const { isSupported, isSubscribed, subscribe, unsubscribe, loading, error } = usePush();
  return (
    <footer className="flex flex-col gap-1 border-t bg-muted/30 px-4 py-2.5">
      <label className="flex items-center justify-between gap-3">
        <span className="flex items-center gap-2 text-xs">
          {isSubscribed ? <BellRing className="size-3.5 text-primary" /> : <BellOff className="size-3.5 text-muted-foreground" />}
          <span>
            <span className="font-medium">Push neste aparelho</span>
            <Link
              href="/app/settings#notificacoes"
              onClick={onNavigate}
              className={cn(buttonVariants({ variant: "link", size: "xs" }), "ml-1 h-auto p-0 text-xs")}
            >
              Preferências
            </Link>
          </span>
        </span>
        <Switch
          size="sm"
          checked={isSubscribed}
          disabled={!isSupported || loading}
          onCheckedChange={(checked) => void (checked ? subscribe() : unsubscribe())}
          aria-label="Notificações push neste aparelho"
        />
      </label>
      {error && <p className="text-xs text-destructive">{error}</p>}
    </footer>
  );
}

