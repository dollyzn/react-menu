"use client";

import { useState } from "react";
import { useParams } from "next/navigation";
import { toast } from "sonner";
import { MoreHorizontal, Pause, Pencil, Play, Trash2 } from "lucide-react";
import type { VariantProps } from "class-variance-authority";
import type { Promotion } from "@react-menu/contracts";
import { AlertDialogDestructive } from "@/components/app/alert-dialog-destructive";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useDeletePromotionMutation, usePausePromotionMutation } from "@/redux/features/discount/discountApi";
import { PromotionDialog } from "./promotion-dialog";

/** Editar / Pausar (or Retomar) / Excluir of a promotion (table row and phone card). */
export function PromotionActions({
  promotion,
  size = "icon",
}: {
  promotion: Promotion;
  size?: VariantProps<typeof buttonVariants>["size"];
}) {
  const { store } = useParams<{ store: string }>();
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [pause] = usePausePromotionMutation();
  const [remove, { isLoading: removing }] = useDeletePromotionMutation();

  const togglePause = async () => {
    const paused = !promotion.paused;
    try {
      await pause({ storeId: store, promotionId: promotion.id, paused }).unwrap();
    } catch {
      return;
    }
    toast.success(paused ? `${promotion.name} pausada: os preços voltaram ao normal` : `${promotion.name} retomada`);
  };

  const destroy = async () => {
    try {
      await remove({ storeId: store, promotionId: promotion.id }).unwrap();
    } catch {
      return;
    }
    setDeleting(false);
    toast.success(`${promotion.name} excluída`);
  };

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={<Button variant="ghost" size={size} className="flex p-0 data-[state=open]:bg-muted" />}
          onClick={(event) => event.stopPropagation()}
        >
          <MoreHorizontal />
          <span className="sr-only">Ações de {promotion.name}</span>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-40" onClick={(event) => event.stopPropagation()}>
          <DropdownMenuItem onClick={() => setEditing(true)}>
            <Pencil /> Editar
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => void togglePause()}>
            {promotion.paused ? (
              <>
                <Play /> Retomar
              </>
            ) : (
              <>
                <Pause /> Pausar
              </>
            )}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" onClick={() => setDeleting(true)}>
            <Trash2 /> Excluir
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <PromotionDialog storeId={store} promotion={promotion} open={editing} onOpenChange={setEditing} />
      <AlertDialogDestructive
        open={deleting}
        onOpenChange={setDeleting}
        loading={removing}
        title={`Excluir ${promotion.name}?`}
        description="Os preços voltam ao normal na hora. Pedidos já feitos guardam o desconto que tiveram. Para só suspender por um tempo, pause."
        confirmLabel="Excluir promoção"
        onConfirm={destroy}
      />
    </>
  );
}
