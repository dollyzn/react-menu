"use client";

import { Check, ShieldQuestion, TriangleAlert, X } from "lucide-react";
import type { AssistantApprovalPreview } from "@react-menu/contracts";
import { Button } from "@/components/ui/button";
import { Item, ItemActions, ItemContent, ItemDescription, ItemFooter, ItemMedia, ItemTitle } from "@/components/ui/item";
import { cn } from "@/lib/utils";
import { ApprovalPreview } from "./approval-preview";
import { approvalDescription, approvalTitle } from "./approval-text";

/**
 * waiting: the last reply asks; skipped: left unanswered and declined by a
 * newer message; failed: approved, but the change didn't go through.
 */
type State = "waiting" | "approved" | "denied" | "skipped" | "failed";

const ANSWERED: Record<Exclude<State, "waiting">, string> = {
  approved: "Aprovado por você.",
  denied: "Recusado: nada foi alterado.",
  skipped: "Ficou sem resposta: nada foi alterado.",
  failed: "Aprovado, mas não deu certo.",
};

/**
 * A write waiting for the person (the Confirmation pattern): what the
 * assistant wants to do and what will change, with Recusar / Aprovar. Once
 * answered it stays as a quiet record of the decision.
 */
export function ApprovalCard({
  preview,
  state,
  onAnswer,
  disabled,
  error,
}: {
  preview: AssistantApprovalPreview;
  state: State;
  /** Why an approved change failed. */
  error?: string;
  onAnswer?: (approved: boolean) => void;
  disabled?: boolean;
}) {
  const waiting = state === "waiting";
  return (
    <Item
      variant="outline"
      size="sm"
      className={cn("items-start", waiting ? "border-warning/40 bg-warning/5" : "bg-muted/30")}
    >
      <ItemMedia
        variant="icon"
        className={cn(
          waiting ? "text-warning" : state === "approved" ? "text-success" : state === "failed" ? "text-destructive" : "text-muted-foreground"
        )}
      >
        {waiting ? <ShieldQuestion /> : state === "approved" ? <Check /> : state === "failed" ? <TriangleAlert /> : <X />}
      </ItemMedia>
      <ItemContent className="min-w-0">
        <ItemTitle>{approvalTitle(preview)}</ItemTitle>
        <ItemDescription className="line-clamp-none">
          {waiting ? approvalDescription(preview) : ANSWERED[state]}
          {state === "failed" && error && <span className="block text-destructive">{error}</span>}
        </ItemDescription>
      </ItemContent>
      {waiting && (
        <ItemFooter className="min-w-0 flex-col items-stretch gap-3">
          {!["store_status", "pickup_time"].includes(preview.kind) && (
            <div
              className={cn(
                "min-w-0 rounded-lg border bg-background",
                // Its own layout fits the width; tables may scroll sideways.
                preview.kind === "create_menu_items" ? "overflow-hidden" : "overflow-x-auto p-2"
              )}
            >
              <ApprovalPreview preview={preview} />
            </div>
          )}
          <ItemActions className="justify-end">
            <Button size="sm" variant="outline" disabled={disabled} onClick={() => onAnswer?.(false)}>
              Recusar
            </Button>
            <Button size="sm" disabled={disabled} onClick={() => onAnswer?.(true)}>
              <Check data-icon="inline-start" />
              Aprovar
            </Button>
          </ItemActions>
        </ItemFooter>
      )}
    </Item>
  );
}
