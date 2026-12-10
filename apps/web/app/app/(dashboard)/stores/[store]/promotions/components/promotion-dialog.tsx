"use client";

import { toast } from "sonner";
import type { Promotion } from "@react-menu/contracts";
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
import { storeListPrefetchArg } from "@/redux/api/listQueryParams";
import { useGetCategoriesByStoreIdQuery } from "@/redux/features/category/categoryApi";
import { useCreatePromotionMutation, useUpdatePromotionMutation } from "@/redux/features/discount/discountApi";
import { useGetItemsByStoreIdQuery } from "@/redux/features/item/itemApi";
import { PromotionFields, promotionInput, promotionValues, usePromotionForm, type PromotionFormValues } from "./promotion-form";

/**
 * "Nova promoção" and "Editar promoção" (`promotion`). The API's refusals
 * (an item of another store, a bad rule) come as its toast.
 */
export function PromotionDialog({
  storeId,
  promotion,
  open,
  onOpenChange,
}: {
  storeId: string;
  /** Null to create (each dialog is one or the other: a row's, or the page's button). */
  promotion: Promotion | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const editing = promotion;
  const { data: itemsRes } = useGetItemsByStoreIdQuery(storeListPrefetchArg(storeId), { skip: !open });
  const { data: categoriesRes } = useGetCategoriesByStoreIdQuery(storeListPrefetchArg(storeId), { skip: !open });
  const [create, creating] = useCreatePromotionMutation();
  const [update, updating] = useUpdatePromotionMutation();
  const busy = creating.isLoading || updating.isLoading;
  const form = usePromotionForm(editing ? promotionValues(editing) : undefined);

  const close = (next: boolean) => {
    if (busy) return;
    onOpenChange(next);
  };

  const submit = async (values: PromotionFormValues) => {
    const input = promotionInput(values);
    try {
      if (editing) await update({ storeId, promotionId: editing.id, input }).unwrap();
      else await create({ storeId, input }).unwrap();
    } catch {
      return; // The API's reason is already on screen.
    }
    toast.success(editing ? "Promoção atualizada" : "Promoção criada: o cardápio já mostra os novos preços");
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={close} onOpenChangeComplete={(next) => !next && form.reset()}>
      <DialogContent className="sm:max-w-xl">
        <form noValidate onSubmit={form.handleSubmit(submit)}>
          <DialogHeader>
            <DialogTitle>{editing ? "Editar promoção" : "Nova promoção"}</DialogTitle>
            <DialogDescription>
              Baixa o preço no cardápio e no PDV sozinha, nos dias e horários escolhidos. Não vale nas vendas de parceiros.
            </DialogDescription>
          </DialogHeader>
          <DialogBody>
            <PromotionFields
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
              {editing ? "Salvar promoção" : "Criar promoção"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
