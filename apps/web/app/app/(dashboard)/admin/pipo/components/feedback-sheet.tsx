"use client";

import { useState } from "react";
import { format, parseISO } from "date-fns";
import { ptBR } from "date-fns/locale";
import { CalendarClock, ImageIcon, MessageSquareQuote, SearchX, Trash2 } from "lucide-react";
import { toast } from "sonner";
import type { AssistantEffort, AssistantFeedbackDetail, AssistantFeedbackStatus } from "@react-menu/contracts";
import { AssistantMessage, UserMessage } from "@/components/app/assistant/assistant-message";
import { ProviderLogo } from "@/components/app/assistant/provider-logo";
import { UserAvatar } from "@/components/app/photo-avatar";
import { AlertDialogDestructive } from "@/components/app/alert-dialog-destructive";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { useLastValue } from "@/hooks/use-last-value";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import type { AssistantUIMessage } from "@/lib/assistant";
import { FEEDBACK_STATUS, REASON_LABEL } from "@/lib/assistant-feedback";
import {
  useDeleteAssistantFeedbackMutation,
  useGetAssistantFeedbackQuery,
  useReviewAssistantFeedbackMutation,
} from "@/redux/features/admin/adminAssistantApi";
import { EFFORT_LABEL, modelParts, RATING_LABEL, toolLabel } from "../labels";
import { RatingIcon, StatusPill } from "./feedback-tab";

const noop = () => undefined;

/** The question and the answer as the person saw them, drawn by the chat's own components. */
function Snapshot({ detail }: { detail: AssistantFeedbackDetail }) {
  const snapshot = detail.snapshot;
  if (!snapshot) {
    return (
      <p className="rounded-xl border border-dashed p-4 text-center text-sm text-muted-foreground">
        A resposta não está mais guardada (passou de 180 dias ou a pessoa apagou a conversa). A avaliação e os motivos continuam.
      </p>
    );
  }
  const question: AssistantUIMessage = {
    id: `${detail.id}-question`,
    role: "user",
    parts: snapshot.question ? [{ type: "text", text: snapshot.question }] : [],
  };
  const answer = {
    id: `${detail.id}-answer`,
    role: "assistant",
    parts: snapshot.answer,
    metadata: snapshot.metadata ?? undefined,
  } as AssistantUIMessage;
  return (
    <div className="flex flex-col gap-4 rounded-xl border bg-muted/20 p-3">
      {snapshot.question && <UserMessage message={question} />}
      {snapshot.questionFiles > 0 && (
        <p className="flex items-center justify-end gap-1 text-xs text-muted-foreground">
          <ImageIcon className="size-3.5" aria-hidden />
          {snapshot.questionFiles === 1 ? "1 foto na pergunta (não guardada)" : `${snapshot.questionFiles} fotos na pergunta (não guardadas)`}
        </p>
      )}
      <AssistantMessage message={answer} last={false} streaming={false} busy onAnswer={noop} actions={false} />
    </div>
  );
}

/** What answered: model, mode, screen, prompt version and the tools. */
function Facts({ detail }: { detail: AssistantFeedbackDetail }) {
  const model = detail.model ? modelParts(detail.model) : null;
  const rows: [string, React.ReactNode][] = [
    [
      "Modelo",
      model ? (
        <span className="inline-flex items-center gap-1.5">
          {model.provider && <ProviderLogo provider={model.provider} className="size-3.5" />}
          {model.model}
        </span>
      ) : (
        "—"
      ),
    ],
    ["Modo", detail.effort ? EFFORT_LABEL[detail.effort as AssistantEffort] : "—"],
    ["Tela", detail.page ?? "—"],
    ["Instruções", detail.promptVersion ? <code className="font-mono text-xs">{detail.promptVersion}</code> : "—"],
  ];
  return (
    <div className="grid gap-3">
      <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
        {rows.map(([label, value]) => (
          <div key={label} className="min-w-0">
            <dt className="text-xs text-muted-foreground">{label}</dt>
            <dd className="truncate">{value}</dd>
          </div>
        ))}
      </dl>
      {detail.tools.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {detail.tools.map((tool) => (
            <Badge key={tool} variant="outline" className="font-normal">
              {toolLabel(tool)}
            </Badge>
          ))}
        </div>
      )}
    </div>
  );
}

/** The triage: status and a note; saved together. */
function Review({ detail }: { detail: AssistantFeedbackDetail }) {
  const [review, { isLoading }] = useReviewAssistantFeedbackMutation();
  const [status, setStatus] = useState<AssistantFeedbackStatus>(detail.status);
  const [note, setNote] = useState(detail.reviewNote ?? "");
  const changed = status !== detail.status || note.trim() !== (detail.reviewNote ?? "");

  const save = async () => {
    try {
      await review({ id: detail.id, data: { status, reviewNote: note.trim() || null } }).unwrap();
      toast.success("Revisão salva");
    } catch {
      // baseApi shows the API's answer.
    }
  };

  return (
    <section aria-labelledby="review-title" className="flex flex-col gap-3 rounded-xl border p-3">
      <h3 id="review-title" className="text-sm font-semibold">
        Revisão
      </h3>
      <ToggleGroup
        aria-label="Situação"
        value={[status]}
        onValueChange={(next) => next[0] && setStatus(next[0] as AssistantFeedbackStatus)}
        variant="outline"
        size="sm"
        spacing={0}
        className="w-full"
      >
        {(Object.keys(FEEDBACK_STATUS) as AssistantFeedbackStatus[]).map((value) => (
          <ToggleGroupItem key={value} value={value} className="flex-1">
            {FEEDBACK_STATUS[value].label}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      <div className="grid gap-1.5">
        <Label htmlFor="review-note">Anotação</Label>
        <Textarea
          id="review-note"
          placeholder="O que foi feito (ajuste no prompt, na ferramenta) ou por que não precisa."
          value={note}
          maxLength={1000}
          rows={3}
          onChange={(event) => setNote(event.target.value)}
        />
      </div>
      <div className="flex items-center gap-2">
        {detail.reviewedBy && detail.reviewedAt && (
          <span className="text-xs text-muted-foreground">
            Por {detail.reviewedBy.name ?? "alguém"} em {format(parseISO(detail.reviewedAt), "dd/MM 'às' HH:mm")}
          </span>
        )}
        <Button size="sm" className="ml-auto" disabled={!changed || isLoading} onClick={() => void save()}>
          Salvar revisão
        </Button>
      </div>
    </section>
  );
}

/** One rating: who, where, what answered, the answer itself and its review. */
export function FeedbackSheet({ id, onClose }: { id: string | null; onClose: () => void }) {
  // While the sheet animates closed it keeps the last rating (and its query).
  const shownId = useLastValue(id);
  const { currentData, isFetching, isError } = useGetAssistantFeedbackQuery(shownId ?? "", { skip: !shownId });
  const detail = currentData?.id === shownId ? currentData : undefined;
  const [remove, { isLoading: removing }] = useDeleteAssistantFeedbackMutation();
  const [confirming, setConfirming] = useState(false);
  // The one deleted here: opened again (Back to its link), it is gone, not read from the cache.
  // Only while open, so the sheet doesn't change as it animates closed.
  const [deletedId, setDeletedId] = useState<string | null>(null);
  const gone = id !== null && id === deletedId;

  const destroy = async () => {
    if (!detail) return;
    try {
      await remove(detail.id).unwrap();
      setDeletedId(detail.id);
      toast.success("Avaliação apagada");
      setConfirming(false);
      onClose();
    } catch {
      // baseApi shows the API's answer.
    }
  };

  return (
    <Sheet open={Boolean(id)} onOpenChange={(open) => !open && onClose()}>
      <SheetContent className="w-full gap-0 sm:max-w-xl">
        {gone || (isError && !isFetching) ? (
          // A link to a rating deleted since, or the request failed.
          <Empty className="h-full">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <SearchX />
              </EmptyMedia>
              <SheetTitle render={<EmptyTitle />}>Avaliação não encontrada</SheetTitle>
              <SheetDescription render={<EmptyDescription />}>
                Ela pode ter sido apagada, ou a conexão falhou. Feche e abra de novo pela lista.
              </SheetDescription>
            </EmptyHeader>
          </Empty>
        ) : !detail ? (
          <div className="flex flex-col gap-3 p-4" aria-busy={isFetching}>
            <SheetHeader className="p-0">
              <SheetTitle>Carregando avaliação…</SheetTitle>
              <SheetDescription className="sr-only">A resposta avaliada e a revisão</SheetDescription>
            </SheetHeader>
            <Skeleton className="h-24 rounded-xl" />
            <Skeleton className="h-64 rounded-xl" />
          </div>
        ) : (
          <>
            <SheetHeader className="border-b">
              <div className="flex items-center gap-2 pr-8">
                <RatingIcon rating={detail.rating} className="size-5" />
                <SheetTitle>{RATING_LABEL[detail.rating]}</SheetTitle>
                <StatusPill status={detail.status} />
              </div>
              <SheetDescription className="flex flex-wrap items-center gap-x-2 gap-y-1">
                {detail.user && <UserAvatar user={detail.user} className="size-5" />}
                <span>
                  {detail.user ? (detail.user.name ?? detail.user.email) : "Conta apagada"} · {detail.store.name} ·{" "}
                  {format(parseISO(detail.createdAt), "EEE, dd/MM 'às' HH:mm", { locale: ptBR })}
                </span>
              </SheetDescription>
            </SheetHeader>

            <div key={detail.id} className="flex flex-1 flex-col gap-5 overflow-y-auto p-4">
              {(detail.reasons.length > 0 || detail.comment) && (
                <section aria-label="O que a pessoa disse" className="flex flex-col gap-2">
                  {detail.reasons.length > 0 && (
                    <div className="flex flex-wrap gap-1">
                      {detail.reasons.map((reason) => (
                        <Badge key={reason} variant="secondary">
                          {REASON_LABEL[reason]}
                        </Badge>
                      ))}
                    </div>
                  )}
                  {detail.comment && (
                    <blockquote className="flex gap-2 rounded-lg bg-muted/50 px-3 py-2 text-sm">
                      <MessageSquareQuote className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
                      {detail.comment}
                    </blockquote>
                  )}
                </section>
              )}
              <Facts detail={detail} />
              <Snapshot detail={detail} />
              {detail.snapshotExpiresAt && (
                <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  <CalendarClock className="size-3.5" aria-hidden />
                  Guardada até {format(parseISO(detail.snapshotExpiresAt), "dd/MM/yyyy")}
                </p>
              )}
              {/* Starts over when the review changes elsewhere (a flipped thumb, another reviewer). */}
              <Review key={`${detail.status}:${detail.reviewedAt ?? ""}:${detail.reviewNote ?? ""}`} detail={detail} />
            </div>

            <SheetFooter className="border-t">
              <Button variant="ghost" className="text-destructive hover:text-destructive" onClick={() => setConfirming(true)}>
                <Trash2 /> Apagar avaliação
              </Button>
            </SheetFooter>
          </>
        )}
      </SheetContent>

      <AlertDialogDestructive
        open={confirming}
        onOpenChange={setConfirming}
        title="Apagar esta avaliação?"
        description="Some dos números e da lista, com a resposta guardada. Para avaliações de teste ou que não deviam ficar."
        confirmLabel="Apagar"
        loading={removing}
        onConfirm={() => void destroy()}
      />
    </Sheet>
  );
}
