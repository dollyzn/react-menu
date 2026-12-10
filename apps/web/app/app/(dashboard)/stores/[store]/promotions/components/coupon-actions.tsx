"use client";

import { useState } from "react";
import { useParams } from "next/navigation";
import { toast } from "sonner";
import { Copy, MoreHorizontal, Pause, Pencil, Play, Trash2 } from "lucide-react";
import type { VariantProps } from "class-variance-authority";
import type { Coupon } from "@react-menu/contracts";
import { AlertDialogDestructive } from "@/components/app/alert-dialog-destructive";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useDeleteCouponMutation, usePauseCouponMutation } from "@/redux/features/discount/discountApi";
import { CouponDialog } from "./coupon-dialog";

/**
 * Copiar código / Editar / Pausar (or Retomar) / Excluir of a coupon.
 * Excluir only while no order used it: the orders keep it, so it is paused.
 */
export function CouponActions({
  coupon,
  size = "icon",
}: {
  coupon: Coupon;
  size?: VariantProps<typeof buttonVariants>["size"];
}) {
  const { store } = useParams<{ store: string }>();
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [pause] = usePauseCouponMutation();
  const [remove, { isLoading: removing }] = useDeleteCouponMutation();

  const togglePause = async () => {
    const paused = !coupon.paused;
    try {
      await pause({ storeId: store, couponId: coupon.id, paused }).unwrap();
    } catch {
      return;
    }
    toast.success(paused ? `Cupom ${coupon.code} pausado` : `Cupom ${coupon.code} retomado`);
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(coupon.code);
      toast.success(`${coupon.code} copiado`);
    } catch {
      toast.error("Não foi possível copiar o código.");
    }
  };

  const destroy = async () => {
    try {
      await remove({ storeId: store, couponId: coupon.id }).unwrap();
    } catch {
      setDeleting(false);
      return;
    }
    setDeleting(false);
    toast.success(`Cupom ${coupon.code} excluído`);
  };

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={<Button variant="ghost" size={size} className="flex p-0 data-[state=open]:bg-muted" />}
          onClick={(event) => event.stopPropagation()}
        >
          <MoreHorizontal />
          <span className="sr-only">Ações do cupom {coupon.code}</span>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-44" onClick={(event) => event.stopPropagation()}>
          <DropdownMenuItem onClick={() => void copy()}>
            <Copy /> Copiar código
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => setEditing(true)}>
            <Pencil /> Editar
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => void togglePause()}>
            {coupon.paused ? (
              <>
                <Play /> Retomar
              </>
            ) : (
              <>
                <Pause /> Pausar
              </>
            )}
          </DropdownMenuItem>
          {coupon.uses === 0 && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" onClick={() => setDeleting(true)}>
                <Trash2 /> Excluir
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      <CouponDialog storeId={store} coupon={coupon} open={editing} onOpenChange={setEditing} />
      <AlertDialogDestructive
        open={deleting}
        onOpenChange={setDeleting}
        loading={removing}
        title={`Excluir o cupom ${coupon.code}?`}
        description="Quem tentar usar o código vai ver que ele não existe. Não dá para desfazer."
        confirmLabel="Excluir cupom"
        onConfirm={destroy}
      />
    </>
  );
}
