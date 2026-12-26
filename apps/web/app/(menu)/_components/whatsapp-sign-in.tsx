"use client";

import { BadgeCheck, LogOut } from "lucide-react";
import type { PublicMenu } from "@react-menu/contracts";
import { Button } from "@/components/ui/button";
import { useSignOutCustomerMutation } from "@/redux/features/public/publicApi";
import { useAppDispatch, useAppSelector } from "@/redux/hooks";
import { unlinkStore } from "@/redux/slices/customer";
import { WhatsAppPanel } from "./whatsapp-panel";
import { WhatsAppSignInFlow } from "./whatsapp-sign-in-flow";

type Store = Pick<PublicMenu["store"], "name" | "slug" | "whatsapp">;

/**
 * "Veja todos os seus pedidos" in one store (ADR 0025): the customer proves
 * the phone by sending a code from their WhatsApp (free for the store), or
 * by typing a code the store sends. The session it opens is kept per store
 * on this device; the list of orders above fills in as the confirmation.
 */
export function WhatsAppSignIn({
  store,
  signedIn,
  className,
}: {
  store: Store;
  signedIn?: { name: string | null; phone: string };
  className?: string;
}) {
  const dispatch = useAppDispatch();
  const token = useAppSelector((state) => state.customer.tokens?.[store.slug]);
  const [signOut] = useSignOutCustomerMutation();
  const id = `whatsapp-${store.slug}`;

  if (token) {
    return (
      <WhatsAppPanel
        id={id}
        className={className}
        title="Conectado pelo WhatsApp"
        description={<>Todos os seus pedidos na {store.name} aparecem aqui, em qualquer celular.</>}
      >
        <div className="flex items-center gap-3 rounded-xl bg-muted/50 p-3">
          <BadgeCheck className="size-5 shrink-0 text-success" />
          <div className="min-w-0 flex-1 text-sm">
            <p className="truncate font-medium">{signedIn?.name ?? "Seu número"}</p>
            {signedIn && <p className="text-muted-foreground tabular-nums">{signedIn.phone}</p>}
          </div>
          <Button
            variant="ghost"
            size="sm"
            className="shrink-0 rounded-full text-muted-foreground"
            onClick={() => {
              void signOut({ slug: store.slug, token });
              dispatch(unlinkStore(store.slug));
            }}
          >
            <LogOut /> Sair
          </Button>
        </div>
      </WhatsAppPanel>
    );
  }

  if (!store.whatsapp.login) return null;
  return <WhatsAppSignInFlow id={id} className={className} store={store} codeAvailable={store.whatsapp.login.code} />;
}
