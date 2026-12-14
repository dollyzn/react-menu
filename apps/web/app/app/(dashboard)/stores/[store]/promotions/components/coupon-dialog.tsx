"use client";

import { toast } from "sonner";
import type { Coupon } from "@react-menu/contracts";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { errorCode, getErrorMessage } from "@/utils/get-error-message";
import { useCreateCouponMutation, useUpdateCouponMutation } from "@/redux/features/discount/discountApi";
import { storeListPrefetchArg } from "@/redux/api/listQueryParams";
import { useGetCategoriesByStoreIdQuery } from "@/redux/features/category/categoryApi";
import { useGetItemsByStoreIdQuery } from "@/redux/features/item/itemApi";
import { CouponFields, couponInput, couponValues, useCouponForm, type CouponFormValues } from "./coupon-form";

/** "Novo cupom" and "Editar cupom" (`coupon`). A code already taken comes back on its field. */
export function CouponDialog({
  storeId,
  coupon,
  open,
  onOpenChange,
}: {
  storeId: string;
  /** Null to create (each dialog is one or the other). */
  coupon: Coupon | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { data: itemsRes } = useGetItemsByStoreIdQuery(storeListPrefetchArg(storeId), { skip: !open });
  const { data: categoriesRes } = useGetCategoriesByStoreIdQuery(storeListPrefetchArg(storeId), { skip: !open });
  const [create, creating] = useCreateCouponMutation();
  const [update, updating] = useUpdateCouponMutation();
  const busy = creating.isLoading || updating.isLoading;
  const form = useCouponForm(coupon ? couponValues(coupon) : undefined);

  const close = (next: boolean) => {
    if (busy) return;
    onOpenChange(next);
  };

  const submit = async (values: CouponFormValues) => {
    const input = couponInput(values);
    try {
      if (coupon) await update({ storeId, couponId: coupon.id, input }).unwrap();
      else await create({ storeId, input }).unwrap();
    } catch (error) {
      if (errorCode(error) === "E_COUPON_CODE_TAKEN") form.setError("code", { message: getErrorMessage(error) });
      return;
    }
    toast.success(coupon ? `Cupom ${input.code} atualizado` : `Cupom ${input.code} criado`);
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={close} onOpenChangeComplete={(next) => !next && form.reset()}>
      <DialogContent className="sm:max-w-xl">
        <form noValidate onSubmit={form.handleSubmit(submit)}>
          <DialogHeader>
            <DialogTitle>{coupon ? `Editar cupom ${coupon.code}` : "Novo cupom"}</DialogTitle>
            <DialogDescription>
              Um código que tira um valor do pedido, digitado pelo cliente na sacola ou pelo atendente no PDV.
            </DialogDescription>
          </DialogHeader>
          <DialogBody>
            <CouponFields
              form={form}
              items={itemsRes?.data ?? []}
              categories={categoriesRes?.data ?? []}
              disabled={busy}
            />
          </DialogBody>
          <DialogFooter>
            <Button type="button" variant="outline" disabled={busy} onClick={() => close(false)}>
              Cancelar
            </Button>
            <Button type="submit" loading={busy}>
              {coupon ? "Salvar cupom" : "Criar cupom"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
