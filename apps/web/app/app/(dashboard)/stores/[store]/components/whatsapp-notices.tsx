"use client";

import { ChevronDown, Copy, ExternalLink, KeyRound, MessageCircleReply } from "lucide-react";
import type { WhatsAppConnection, WhatsAppLoginStep, WhatsAppNotice, WhatsAppTemplate } from "@react-menu/contracts";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import { WhatsAppText } from "@/components/app/whatsapp/whatsapp-text";

const TEMPLATE_STATUS: Record<string, { label: string; tone: string }> = {
  APPROVED: { label: "Aprovado", tone: "bg-success/15 text-success" },
  PENDING: { label: "Em análise", tone: "bg-warning/15 text-warning" },
  IN_APPEAL: { label: "Em recurso", tone: "bg-warning/15 text-warning" },
  REJECTED: { label: "Recusado", tone: "bg-destructive/10 text-destructive" },
  PAUSED: { label: "Pausado", tone: "bg-destructive/10 text-destructive" },
  DISABLED: { label: "Desativado", tone: "bg-destructive/10 text-destructive" },
  MISSING: { label: "Não criado", tone: "bg-muted text-muted-foreground" },
  SUBMITTING: { label: "Enviando à Meta", tone: "bg-muted text-muted-foreground" },
};

/** Meta's review of a template, as a small pill. */
export function TemplateStatus({ template }: { template: Pick<WhatsAppTemplate, "status"> }) {
  const status = TEMPLATE_STATUS[template.status] ?? { label: template.status, tone: "bg-muted text-muted-foreground" };
  return (
    <span className={cn("rounded-full px-2 py-0.5 text-[11px] font-medium whitespace-nowrap", status.tone)}>
      {status.label}
    </span>
  );
}

/** The message as the customer sees it in WhatsApp (example values). */
function MessagePreview({ preview }: { preview: WhatsAppNotice["preview"] }) {
  return (
    <div className="rounded-xl bg-[#efeae2] p-3 dark:bg-[#0b141a]">
      <div className="max-w-sm overflow-hidden rounded-lg rounded-tl-none bg-white text-sm text-[#111b21] shadow-xs dark:bg-[#202c33] dark:text-[#e9edef]">
        <p className="px-3 pt-2 pb-1.5 whitespace-pre-line">
          <WhatsAppText text={preview.text} />
        </p>
        {preview.button && (
          <p className="flex items-center justify-center gap-1.5 border-t border-black/10 py-2 font-medium text-[#008069] dark:border-white/10 dark:text-[#00a884]">
            {preview.button === "Copiar código" ? <Copy className="size-4" /> : <ExternalLink className="size-4" />}{" "}
            {preview.button}
          </p>
        )}
      </div>
    </div>
  );
}

/** The panel grows and shrinks with its content (the system's collapsible pattern). */
export const GROW =
  "h-(--collapsible-panel-height) overflow-hidden transition-[height] duration-200 ease-out motion-reduce:transition-none data-ending-style:h-0 data-starting-style:h-0";

/**
 * One message the store sends: a marker, what it is and when it goes out,
 * its template's review (when it has one), an optional switch, and "Ver
 * mensagem", which grows into the message as the customer reads it.
 */
function MessageRow({
  marker,
  active,
  label,
  when,
  template,
  badge,
  preview,
  control,
}: {
  marker: React.ReactNode;
  active: boolean;
  label: string;
  when: string;
  template: WhatsAppTemplate | null;
  badge?: React.ReactNode;
  preview: WhatsAppNotice["preview"];
  control?: React.ReactNode;
}) {
  return (
    // The first and last rows follow the list's rounded corners, so a dimmed
    // row's background stays inside its border.
    <li className={cn("p-3 transition-colors first:rounded-t-xl last:rounded-b-xl", !active && "bg-muted/30")}>
      <Collapsible>
        <div className="flex items-start gap-3">
          <span
            className={cn(
              "mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold",
              active ? "bg-whatsapp/15 text-whatsapp" : "bg-muted text-muted-foreground"
            )}
            aria-hidden
          >
            {marker}
          </span>
          <div className="min-w-0 flex-1">
            <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
              {label} {template ? <TemplateStatus template={template} /> : badge}
            </p>
            <p className="text-xs text-muted-foreground">{when}</p>
            {template?.reason && <p className="text-xs text-destructive">{template.reason}</p>}
            {template?.category === "MARKETING" && (
              <p className="text-xs text-warning">A Meta classificou como marketing (custa mais).</p>
            )}
            <CollapsibleTrigger className="group mt-1 inline-flex items-center gap-1 rounded text-xs font-medium text-primary outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
              Ver mensagem
              <ChevronDown className="size-3.5 transition-transform duration-200 group-data-[panel-open]:rotate-180 motion-reduce:transition-none" />
            </CollapsibleTrigger>
          </div>
          {control}
        </div>
        <CollapsibleContent className={GROW}>
          {/* Spacing inside the panel, so it grows from nothing. */}
          <div className="pt-3 pl-9">
            <MessagePreview preview={preview} />
          </div>
        </CollapsibleContent>
      </Collapsible>
    </li>
  );
}

const FREE = <span className="rounded-full bg-success/15 px-2 py-0.5 text-[11px] font-medium text-success">Grátis</span>;

/**
 * The order notices (ADR 0025): first how the customer turns them on (the
 * tracking page's button sends "Quero acompanhar meu pedido", answered with
 * the order), then each notice with its switch and the message as the
 * customer reads it. All free text inside the window their message opened.
 */
export function NoticeList({
  follow,
  notices,
  disabled,
  onToggle,
}: {
  follow: NonNullable<WhatsAppConnection["account"]>["follow"];
  notices: WhatsAppNotice[];
  disabled: boolean;
  onToggle: (notice: WhatsAppNotice, on: boolean) => void;
}) {
  return (
    <ol className="divide-y rounded-xl border">
      <MessageRow
        marker={<MessageCircleReply className="size-3.5" />}
        active={!disabled && notices.some((notice) => notice.enabled)}
        label="O cliente pede para acompanhar"
        when={`Na página do pedido, "Acompanhar pelo WhatsApp" abre a conversa com "${follow.message}". A resposta mostra o pedido; o pedido é achado pelo número de quem escreveu.`}
        template={null}
        badge={FREE}
        preview={follow.preview}
      />
      {notices.map((notice, index) => (
        <MessageRow
          key={notice.kind}
          marker={index + 1}
          active={!disabled && notice.enabled}
          label={notice.label}
          when={notice.when}
          template={null}
          badge={FREE}
          preview={notice.preview}
          control={
            <Switch
              checked={notice.enabled}
              disabled={disabled}
              aria-label={`Enviar "${notice.label}"`}
              onCheckedChange={(checked) => onToggle(notice, checked)}
            />
          }
        />
      ))}
    </ol>
  );
}

/** The two ways of the history sign-in, with what the customer receives. */
export function LoginStepList({ steps, active }: { steps: WhatsAppLoginStep[]; active: boolean }) {
  return (
    <ul className="divide-y rounded-xl border">
      {steps.map((step) => (
        <MessageRow
          key={step.kind}
          marker={step.kind === "message" ? <MessageCircleReply className="size-3.5" /> : <KeyRound className="size-3.5" />}
          active={active && (!step.template || step.template.status === "APPROVED")}
          label={step.label}
          when={step.when}
          template={step.template}
          badge={FREE}
          preview={step.preview}
        />
      ))}
    </ul>
  );
}
