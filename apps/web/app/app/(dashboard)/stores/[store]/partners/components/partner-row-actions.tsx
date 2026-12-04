"use client";

import { useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { toast } from "sonner";
import { ArrowUpRight, MoreHorizontal, Pause, Play, Trash2, UserPlus } from "lucide-react";
import type { VariantProps } from "class-variance-authority";
import type { StorePartner } from "@react-menu/contracts";
import { AlertDialogDestructive } from "@/components/app/alert-dialog-destructive";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useDeletePartnerMutation, usePausePartnerMutation } from "@/redux/features/partner/partnersApi";

/** What else goes with a deleted partner: its people's access and its machines. */
function deleteDescription(partner: StorePartner) {
  const parts = ["Ele sai da lista de parceiros."];
  if (partner.membersCount === 1) parts.push("A pessoa do parceiro perde o acesso à loja.");
  if (partner.membersCount > 1) parts.push(`As ${partner.membersCount} pessoas do parceiro perdem o acesso à loja.`);
  if (partner.terminals.length === 1) parts.push(`A maquininha ${partner.terminals[0].name} volta para a loja.`);
  if (partner.terminals.length > 1) parts.push("As maquininhas emprestadas voltam para a loja.");
  parts.push("Não dá para desfazer.");
  return parts.join(" ");
}

/**
 * Abrir / Convidar pessoa / Pausar vendas of a partner (table row, phone
 * card and the partner's page), and Excluir for one that never sold (one
 * made to try things out); the rest are paused, their history kept.
 */
export function PartnerActions({
  partner,
  size = "icon",
  showOpen = true,
  onDeleting,
}: {
  partner: StorePartner;
  size?: VariantProps<typeof buttonVariants>["size"];
  showOpen?: boolean;
  /** The partner's page: stops reading the partner while it is deleted (and again if refused). */
  onDeleting?: (deleting: boolean) => void;
}) {
  const { store } = useParams<{ store: string }>();
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [pause, { isLoading }] = usePausePartnerMutation();
  const [remove, { isLoading: removing }] = useDeletePartnerMutation();
  const paused = Boolean(partner.pausedAt);

  const toggle = async () => {
    await pause({ storeId: store, partnerId: partner.id, paused: !paused }).unwrap();
    setConfirming(false);
    toast.success(paused ? `Vendas de ${partner.name} liberadas` : `Vendas de ${partner.name} pausadas`);
  };

  const destroy = async () => {
    onDeleting?.(true);
    try {
      await remove({ storeId: store, partnerId: partner.id }).unwrap();
    } catch (error) {
      onDeleting?.(false);
      // The API's reason is already on screen. It sold meanwhile: nothing to retry (pause instead).
      if ((error as { status?: unknown }).status === 409) setDeleting(false);
      return;
    }
    setDeleting(false);
    toast.success(`${partner.name} excluído`);
    // On its own page: back to the list.
    if (!showOpen) router.replace(`/app/stores/${store}/partners`);
  };

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={<Button variant="ghost" size={size} className="flex p-0 data-[state=open]:bg-muted" />}
          onClick={(event) => event.stopPropagation()}
        >
          <MoreHorizontal />
          <span className="sr-only">Ações de {partner.name}</span>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-44" onClick={(event) => event.stopPropagation()}>
          {showOpen && (
            <DropdownMenuItem render={<Link href={`/app/stores/${store}/partners/${partner.id}`} />}>
              <ArrowUpRight /> Abrir
            </DropdownMenuItem>
          )}
          <DropdownMenuItem onClick={() => router.push(`/app/stores/${store}/members`)}>
            <UserPlus /> Convidar pessoa
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          {paused ? (
            <DropdownMenuItem onClick={() => void toggle()}>
              <Play /> Liberar vendas
            </DropdownMenuItem>
          ) : (
            <DropdownMenuItem variant="destructive" onClick={() => setConfirming(true)}>
              <Pause /> Pausar vendas
            </DropdownMenuItem>
          )}
          {!partner.hasSales && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" onClick={() => setDeleting(true)}>
                <Trash2 /> Excluir parceiro
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      <AlertDialogDestructive
        open={confirming}
        onOpenChange={setConfirming}
        loading={isLoading}
        title={`Pausar as vendas de ${partner.name}?`}
        description="O parceiro continua vendo os pedidos e a comissão, mas não consegue vender até você liberar de novo."
        confirmLabel="Pausar vendas"
        onConfirm={toggle}
      />
      <AlertDialogDestructive
        open={deleting}
        onOpenChange={setDeleting}
        loading={removing}
        title={`Excluir ${partner.name}?`}
        description={deleteDescription(partner)}
        confirmLabel="Excluir parceiro"
        onConfirm={destroy}
      />
    </>
  );
}
