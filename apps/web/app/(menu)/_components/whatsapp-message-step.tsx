"use client";

import { useEffect, useRef } from "react";
import type { CustomerLoginChallenge, PublicMenu } from "@react-menu/contracts";
import { Icons } from "@/components/app/icons";
import { Button, buttonVariants } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";
import { usePollCustomerLoginMutation } from "@/redux/features/public/publicApi";
import { errorCode } from "@/utils/get-error-message";
import { WHATSAPP_BUTTON } from "../_lib/whatsapp-button";

/** How often the page asks whether the customer's message arrived. */
const POLL_MS = 2500;

/**
 * The code to send and the link that writes it in WhatsApp; the page asks
 * every few seconds (and as soon as it is visible again, coming back from
 * WhatsApp) whether it arrived.
 */
export function MessageStep({
  store,
  challenge,
  opened,
  onVerified,
  onExpired,
  onCancel,
}: {
  store: Pick<PublicMenu["store"], "name" | "slug">;
  challenge: Extract<CustomerLoginChallenge, { method: "message" }>;
  /** The WhatsApp tab was opened by the first tap. */
  opened: boolean;
  onVerified: (token: string) => void;
  onExpired: () => void;
  onCancel: () => void;
}) {
  const [poll] = usePollCustomerLoginMutation();
  const busy = useRef(false);
  /** After a 429 the page waits before asking again (many customers on one IP). */
  const resumeAt = useRef(0);

  useEffect(() => {
    let stopped = false;
    const check = async () => {
      if (busy.current || stopped || document.visibilityState !== "visible") return;
      if (Date.now() < resumeAt.current) return;
      busy.current = true;
      try {
        const result = await poll({ slug: store.slug, id: challenge.id, secret: challenge.secret }).unwrap();
        if (!stopped && result.status === "verified") onVerified(result.customerToken);
      } catch (err) {
        const code = errorCode(err);
        if (!stopped && (code === "E_LOGIN_EXPIRED" || code === "E_LOGIN_NOT_FOUND")) onExpired();
        if ((err as { status?: unknown })?.status === 429) resumeAt.current = Date.now() + 20_000;
        // Anything else (a dropped connection): the next round asks again.
      } finally {
        busy.current = false;
      }
    };
    const timer = setInterval(() => void check(), POLL_MS);
    const onVisible = () => void check();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      stopped = true;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [challenge.id, challenge.secret, poll, onExpired, onVerified, store.slug]);

  return (
    <>
      <ol className="flex flex-col gap-2 text-sm">
        <li className="flex gap-2.5">
          <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-semibold">1</span>
          {opened ? (
            <span>
              O WhatsApp abriu com a mensagem para a {store.name} já escrita. Não abriu? Toque em{" "}
              <span className="font-medium">Abrir o WhatsApp</span>.
            </span>
          ) : (
            <span>
              Toque em <span className="font-medium">Abrir o WhatsApp</span>: a mensagem para a {store.name} já vai
              escrita.
            </span>
          )}
        </li>
        <li className="flex gap-2.5">
          <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-semibold">2</span>
          <span>Envie e volte para esta tela. Ela atualiza sozinha.</span>
        </li>
      </ol>
      <div className="flex items-center justify-between gap-3 rounded-xl bg-muted/50 px-3 py-2">
        <span className="text-xs text-muted-foreground">Código na mensagem</span>
        <span className="font-mono text-lg font-bold tracking-[0.25em]" aria-label={`Código ${challenge.code}`}>
          {challenge.code}
        </span>
      </div>
      {/* A real link (it leaves for WhatsApp in a new tab), styled as the main action. */}
      <a
        href={challenge.link}
        target="_blank"
        rel="noopener noreferrer"
        className={cn(
          buttonVariants({ size: "lg", variant: opened ? "outline" : "default" }),
          "h-11 w-full rounded-full",
          !opened && WHATSAPP_BUTTON
        )}
      >
        <Icons.whatsapp /> Abrir o WhatsApp
      </a>
      <div className="flex items-center justify-between gap-2">
        <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
          <Spinner /> Esperando sua mensagem…
        </p>
        <Button variant="ghost" size="sm" className="rounded-full text-muted-foreground" onClick={onCancel}>
          Cancelar
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">Número da loja: {challenge.displayPhoneNumber}</p>
    </>
  );
}
