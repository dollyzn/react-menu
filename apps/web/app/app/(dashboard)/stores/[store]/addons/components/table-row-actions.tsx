"use client";

import { useState } from "react";
import { Row } from "@/components/app/data-table/features";
import { MoreHorizontal, Edit, Trash2, CookingPot } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { RecipeDialog } from "@/components/app/inventory/recipe-dialog";
import { UpdateAddonDialog } from "./update-addon-dialog";
import { DeleteAddonDialog } from "./delete-addon-dialog";
import { VariantProps } from "class-variance-authority";

interface RowActionsProps {
  row: Row<Addon>;
  size?: VariantProps<typeof buttonVariants>["size"];
}

export function RowActions({ row, size = "icon" }: RowActionsProps) {
  const [isDeleteModalOpen, setIsDeleteModalOpen] = useState(false);
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [isRecipeOpen, setIsRecipeOpen] = useState(false);
  const addon = row.original;

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              variant="ghost"
              size={size}
              className="flex p-0 data-[state=open]:bg-muted"
            />
          }
        >
          <MoreHorizontal />
          <span className="sr-only">Abrir menu</span>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-40">
          <DropdownMenuItem onClick={() => setIsEditModalOpen(true)}>
            <Edit />
            Editar
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => setIsRecipeOpen(true)}>
            <CookingPot />
            Receita
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" onClick={() => setIsDeleteModalOpen(true)}>
            <Trash2 />
            Excluir
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <UpdateAddonDialog
        open={isEditModalOpen}
        onOpenChange={setIsEditModalOpen}
        row={row}
      />

      <RecipeDialog
        owner={{ kind: "addon", id: addon.id, name: addon.name }}
        open={isRecipeOpen}
        onOpenChange={setIsRecipeOpen}
      />

      <DeleteAddonDialog
        open={isDeleteModalOpen}
        onOpenChange={setIsDeleteModalOpen}
        row={row}
      />
    </>
  );
}
