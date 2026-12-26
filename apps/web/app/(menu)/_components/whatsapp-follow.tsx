import type { PublicOrder } from "@react-menu/contracts";
import { Icons } from "@/components/app/icons";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { WHATSAPP_BUTTON } from "../_lib/whatsapp-button";

/**
 * "Acompanhar pelo WhatsApp" (ADR 0025): the store's chat with the message
 * written; sending it turns the notices on for this order (the store finds
 * it by the number it came from). Once followed, it says so: the page
 * refetches on the order's realtime event.
 */
export function WhatsAppFollow({ follow }: { follow: NonNullable<PublicOrder["whatsapp"]> }) {
  if (follow.following) {
    return (
      <p role="status" className="mt-4 inline-flex items-center gap-1.5 text-sm text-success">
        <Icons.whatsapp className="size-4 shrink-0" /> Você vai receber os avisos pelo WhatsApp.
      </p>
    );
  }
  return (
    <div className="mt-4 flex flex-col items-center gap-1.5">
      <a
        href={follow.link}
        target="_blank"
        rel="noopener noreferrer"
        className={cn(
          buttonVariants({ size: "lg" }),
          "h-11",
          WHATSAPP_BUTTON
        )}
      >
        <Icons.whatsapp /> Acompanhar pelo WhatsApp
      </a>
      <p className="text-xs text-muted-foreground">Abre a conversa com a loja com a mensagem pronta: é só enviar.</p>
    </div>
  );
}
