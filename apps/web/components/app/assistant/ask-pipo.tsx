"use client";

import { useParams } from "next/navigation";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useStoreRole } from "@/hooks/use-store-role";
import { ASSISTANT_NAME } from "@/lib/pipo";
import { askPipo } from "@/lib/pipo-ask";
import { useGetAssistantStatusQuery } from "@/redux/features/assistant/assistantApi";
import { PipoGlyph } from "./pipo-glyph";

/** The store has the assistant on and the person can talk to it (`ask` false: not asked yet). */
export function usePipoAvailable(ask = true) {
  const params = useParams<{ store?: string }>();
  const storeId = params.store ?? "";
  const role = useStoreRole(storeId);
  const allowed = storeId !== "" && (role === "manager" || role === "attendant");
  const status = useGetAssistantStatusQuery(storeId, { skip: !allowed || !ask });
  return allowed && Boolean(status.data?.enabled);
}

/**
 * "Perguntar ao Pipo" on a chart or a list: questions about what it shows
 * (with its period, so the answer is about the same numbers). Picking one
 * opens the assistant with it asked. Hidden while the assistant is off.
 */
export function AskPipo({ questions, about }: { questions: string[]; about: string }) {
  const available = usePipoAvailable();
  if (!available || questions.length === 0) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            variant="ghost"
            size="sm"
            aria-label={`Perguntar ao ${ASSISTANT_NAME} sobre ${about}`}
            className="group/pipo -my-1 text-muted-foreground hover:text-primary data-popup-open:text-primary"
          />
        }
      >
        <PipoGlyph className="size-4" />
        <span className="max-sm:hidden">Perguntar</span>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-72 max-w-80">
        <DropdownMenuGroup>
          <DropdownMenuLabel>Perguntar ao {ASSISTANT_NAME}</DropdownMenuLabel>
          {questions.map((question) => (
            <DropdownMenuItem key={question} className="whitespace-normal" onClick={() => askPipo(question)}>
              {question}
            </DropdownMenuItem>
          ))}
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
