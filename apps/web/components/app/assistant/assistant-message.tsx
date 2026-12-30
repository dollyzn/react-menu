"use client";

import { memo, useRef, useState } from "react";
import { Check, CircleX, Copy, Lightbulb, RefreshCw, ShieldQuestion, Sparkles } from "lucide-react";
import { Streamdown, defaultRehypePlugins, type StreamdownProps } from "streamdown";
import type { AssistantApprovalPreview } from "@react-menu/contracts";
import { PhotoAttachment } from "./photo-attachment";
import { ShareAnswerButton } from "./share-answer";
import { Bubble, BubbleContent } from "@/components/ui/bubble";
import { Button } from "@/components/ui/button";
import { Message, MessageContent, MessageFooter } from "@/components/ui/message";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import {
  Trace,
  TraceCollapsible,
  TraceCollapsibleContent,
  TraceCollapsibleTrigger,
  TraceDescription,
  TraceIcon,
  TraceLine,
  TraceTitle,
} from "@/components/ui/trace";
import { useCopied } from "@/hooks/use-copied";
import { seconds, type StepPart, traceSummary } from "./trace-summary";
import {
  type AssistantToolPart,
  type AssistantUIMessage,
  isToolPart,
  TOOL_LABELS,
  toolNameOf,
} from "@/lib/assistant";
import { formatDay } from "@/lib/report-period";
import { cn } from "@/lib/utils";
import { ApprovalCard } from "./approval-card";
import { ToolResult } from "./tool-cards";
import { ToolCallDetails } from "./tool-call";

/**
 * Streamdown's own plugins, with harder links and images: an answer may
 * carry text a customer wrote (a name, a WhatsApp message), and a markdown
 * image the browser loads at once could send data to any host. Images show
 * only their alt text; links stay as Streamdown has them (behind its
 * confirmation; javascript:, data: and file: are always refused).
 */
type Pluggable = NonNullable<StreamdownProps["rehypePlugins"]>[number];
type Plugin = Extract<Pluggable, [unknown, ...unknown[]]>[0];
const [harden] = defaultRehypePlugins.harden as [Plugin, object];
const REHYPE_PLUGINS: Pluggable[] = Object.values({
  ...defaultRehypePlugins,
  harden: [
    harden,
    {
      // Streamdown's own: a link still being written is "streamdown:incomplete-link".
      allowedLinkPrefixes: ["*"],
      allowedProtocols: ["*"],
      allowedImagePrefixes: [],
      allowDataImages: false,
      imageBlockPolicy: "text-only",
    },
  ],
});

/** The reply as markdown (Streamdown), styled like the panel's text. */
export const Markdown = memo(function Markdown({ children, streaming }: { children: string; streaming?: boolean }) {
  return (
    <Streamdown
      mode={streaming ? "streaming" : "static"}
      isAnimating={streaming}
      controls={false}
      rehypePlugins={REHYPE_PLUGINS}
      className="flex min-w-0 flex-col gap-2 text-sm leading-relaxed [&_ol]:list-decimal [&_ol]:pl-5 [&_strong]:font-semibold [&_table]:text-xs [&_ul]:list-disc [&_ul]:pl-5"
    >
      {children}
    </Streamdown>
  );
});

const textOf = (message: AssistantUIMessage) =>
  message.parts
    .filter((part) => part.type === "text")
    .map((part) => (part.type === "text" ? part.text : ""))
    .join("\n\n")
    .trim();

/**
 * One thought of the model: providers send summaries that start with a bold
 * heading ("**Checking the stock**"), which becomes the step's title.
 */
// Memoized: a finished thought doesn't render again with every chunk of the next.
const ReasoningStep = memo(function ReasoningStep({ text, running, ms }: { text: string; running: boolean; ms?: number }) {
  const heading = text.trim().match(/^\*\*(.+?)\*\*\s*/);
  const title = heading?.[1] ?? (running ? "Pensando" : "Pensou");
  const body = (heading ? text.trim().slice(heading[0].length) : text).trim();
  const line = (
    <TraceLine status={running ? "running" : undefined}>
      <TraceIcon>
        <Lightbulb />
      </TraceIcon>
      <TraceTitle>{title}</TraceTitle>
      {!running && ms !== undefined && <TraceDescription>{seconds(ms)}</TraceDescription>}
    </TraceLine>
  );
  if (!body) return line;
  return (
    <TraceCollapsible>
      <TraceCollapsibleTrigger>{line}</TraceCollapsibleTrigger>
      <TraceCollapsibleContent className="text-xs [&_p]:text-xs">
        <Markdown streaming={running}>{body}</Markdown>
      </TraceCollapsibleContent>
    </TraceCollapsible>
  );
});

/**
 * The steps of a turn (Chain of Thought pattern): one summary line, "Pensou
 * em 3 passos", that opens into each thought and tool call; open while it
 * runs. Without any thinking, the tool lines show by themselves (the same
 * tree, without the summary line: a first thought arriving later doesn't
 * remount them).
 *
 * `active`: the reply is streaming and nothing came after these steps yet.
 * It stays "Pensando" (and open) between one step and the next, when no part
 * is running for a moment, and closes once, when the answer starts.
 */
function ChainOfThought({
  parts,
  streaming,
  active,
  timeOf,
}: {
  parts: StepPart[];
  streaming: boolean;
  active: boolean;
  /** How long a thought took (server-timed, from the message's metadata). */
  timeOf: (part: StepPart) => number | undefined;
}) {
  const [open, setOpen] = useState<boolean>();
  const steps = parts.filter((part) => part.type !== "reasoning" || part.text.trim() || (streaming && part.state === "streaming"));
  const rows = steps.map((part, index) =>
    part.type === "reasoning" ? (
      <ReasoningStep key={index} text={part.text} running={streaming && part.state === "streaming"} ms={timeOf(part)} />
    ) : (
      <ToolRow key={part.toolCallId} part={part} streaming={streaming} />
    )
  );

  const { summary, running, openByDefault, title, detail } = traceSummary(steps, active, timeOf);
  // Tool calls alone: their rows by themselves, nothing to fold. The tree
  // stays the same (the summary line is a hole), so the rows never remount.
  const folded = Boolean(summary);
  return (
    <Trace>
      <TraceCollapsible open={folded ? (open ?? openByDefault) : true} onOpenChange={setOpen}>
        {folded && (
          <TraceCollapsibleTrigger>
            <TraceLine status={running ? "running" : undefined}>
              <TraceIcon className={cn(running && "step-twinkle")}>
                <Sparkles />
              </TraceIcon>
              <TraceTitle>{title}</TraceTitle>
              {detail && <TraceDescription>{detail}</TraceDescription>}
            </TraceLine>
          </TraceCollapsibleTrigger>
        )}
        <TraceCollapsibleContent keepMounted className={cn(folded && "pl-3", running && "step-rail")}>
          <Trace>{rows}</Trace>
        </TraceCollapsibleContent>
      </TraceCollapsible>
    </Trace>
  );
}

/** Before the first word of a reply: one quiet line, under the person's message. */
export function ThinkingLine() {
  return (
    <Trace>
      <TraceLine status="running">
        <TraceIcon>
          <span className="step-dots">
            <span />
            <span />
            <span />
          </span>
        </TraceIcon>
        <TraceTitle>Pensando</TraceTitle>
      </TraceLine>
    </Trace>
  );
}

/** What a call was about, read from its input ("10/11 a 16/11", "carne"). */
function inputSummary(part: AssistantToolPart) {
  const input = (part.input ?? {}) as Record<string, unknown>;
  const day = (value: unknown) => (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) ? formatDay(value) : null);
  const from = day(input.from ?? input.baseFrom);
  const to = day(input.to ?? input.baseTo);
  const range = from && to ? (from === to ? from : `${from} a ${to}`) : null;
  const text = typeof input.customer === "string" ? input.customer : typeof input.query === "string" ? input.query : typeof input.search === "string" && input.search ? input.search : null;
  const order = typeof input.number === "number" ? `#${input.number}` : null;
  return [order, text && `“${text}”`, range].filter(Boolean).join(" · ") || null;
}

/** One tool call as a step (Tool pattern): running, done, failed or declined. */
function ToolRow({ part, streaming }: { part: AssistantToolPart; streaming: boolean }) {
  const label = TOOL_LABELS[toolNameOf(part)] ?? { running: "Consultando", done: "Consultou", icon: Sparkles };
  const Icon = label.icon;
  const summary = inputSummary(part);
  const description = summary && <TraceDescription className="truncate">{summary}</TraceDescription>;

  const details = (
    <TraceCollapsibleContent>
      <ToolCallDetails
        name={toolNameOf(part)}
        input={part.input}
        output={part.state === "output-available" ? part.output : undefined}
        errorText={part.state === "output-error" ? part.errorText : undefined}
      />
    </TraceCollapsibleContent>
  );

  if (part.state === "output-error") {
    return (
      <TraceCollapsible>
        <TraceCollapsibleTrigger>
          <TraceLine status="error">
            <TraceIcon>
              <CircleX />
            </TraceIcon>
            <TraceTitle>Não deu: {label.running.toLowerCase()}</TraceTitle>
          </TraceLine>
        </TraceCollapsibleTrigger>
        {details}
      </TraceCollapsible>
    );
  }
  if (part.state === "output-denied" || (part.state === "approval-responded" && !part.approval.approved)) {
    return (
      <TraceCollapsible>
        <TraceCollapsibleTrigger>
          <TraceLine>
            <TraceIcon>
              <CircleX />
            </TraceIcon>
            <TraceTitle>Recusado: {label.running.toLowerCase()}</TraceTitle>
            {description}
          </TraceLine>
        </TraceCollapsibleTrigger>
        {details}
      </TraceCollapsible>
    );
  }
  if (part.state === "approval-requested") {
    return (
      <TraceLine status="pending">
        <TraceIcon>
          <ShieldQuestion />
        </TraceIcon>
        <TraceTitle>Esperando sua aprovação</TraceTitle>
      </TraceLine>
    );
  }
  if (part.state === "output-available") {
    return (
      <TraceCollapsible>
        <TraceCollapsibleTrigger>
          <TraceLine>
            <TraceIcon>
              <Icon />
            </TraceIcon>
            <TraceTitle>{label.done}</TraceTitle>
            {description}
          </TraceLine>
        </TraceCollapsibleTrigger>
        {details}
      </TraceCollapsible>
    );
  }
  // input-streaming / input-available / approved and running.
  return (
    <TraceLine status={streaming ? "running" : "error"}>
      <TraceIcon>{streaming ? <Icon /> : <CircleX />}</TraceIcon>
      <TraceTitle>{streaming ? label.running : `Interrompido: ${label.running.toLowerCase()}`}</TraceTitle>
      {description}
    </TraceLine>
  );
}

type Segment =
  | { kind: "steps"; parts: StepPart[] }
  | { kind: "text"; text: string; last: boolean };

/** Steps grouped between texts, in the order they came. */
function segmentsOf(message: AssistantUIMessage): Segment[] {
  const segments: Segment[] = [];
  for (const part of message.parts) {
    if (part.type === "text") {
      if (part.text.trim()) segments.push({ kind: "text", text: part.text, last: false });
    } else if (part.type === "reasoning" || isToolPart(part)) {
      const last = segments.at(-1);
      if (last?.kind === "steps") last.parts.push(part as never);
      else segments.push({ kind: "steps", parts: [part as never] });
    }
  }
  const lastText = segments.findLast((segment) => segment.kind === "text");
  if (lastText?.kind === "text") lastText.last = true;
  return segments;
}

/** The approval card's data of a call (a `data-approval` part with the call's id). */
function previewOf(message: AssistantUIMessage, toolCallId: string) {
  for (const part of message.parts) {
    if (part.type === "data-approval" && part.id === toolCallId) return part.data as AssistantApprovalPreview;
  }
  return null;
}

export function UserMessage({ message, waiting }: { message: AssistantUIMessage; waiting?: boolean }) {
  const text = textOf(message);
  const photos = message.parts.filter((part) => part.type === "file");
  const bubble = (
    <Message align="end">
      <MessageContent>
        {photos.length > 0 && (
          <div className="flex flex-wrap justify-end gap-2">
            {photos.map((photo, index) =>
              photo.type === "file" ? <PhotoAttachment key={index} photo={photo} className="w-52" /> : null
            )}
          </div>
        )}
        {text && (
          <Bubble align="end" variant="muted">
            <BubbleContent className="whitespace-pre-wrap">{text}</BubbleContent>
          </Bubble>
        )}
      </MessageContent>
    </Message>
  );
  if (!waiting) return bubble;
  return (
    <div className="flex flex-col gap-6">
      {bubble}
      <ThinkingLine />
    </div>
  );
}

function CopyButton({ text }: { text: string }) {
  const { copied, copy } = useCopied();
  return (
    <Tooltip>
      <TooltipTrigger render={<Button variant="ghost" size="icon-sm" aria-label="Copiar resposta" onClick={() => copy(text)} />}>
        {copied ? <Check /> : <Copy />}
      </TooltipTrigger>
      <TooltipContent>{copied ? "Copiado!" : "Copiar"}</TooltipContent>
    </Tooltip>
  );
}

/** Writes this reply made after an approval: "Gerar de novo" would lose them. */
export function changedData(message: AssistantUIMessage) {
  return message.parts.some((part) => isToolPart(part) && "approval" in part && part.approval?.approved === true);
}

export function AssistantMessage({
  message,
  last,
  streaming,
  busy,
  onRetry,
  onAnswer,
  question,
  rating,
  actions = true,
}: {
  message: AssistantUIMessage;
  /** The newest message: only its approvals can still be answered. */
  last: boolean;
  /** This reply is the one streaming now. */
  streaming: boolean;
  busy: boolean;
  /** Only on the last reply. */
  onRetry?: () => void;
  onAnswer: (approvalId: string, approved: boolean) => void;
  /** What the person asked (it heads the answer's image). */
  question?: string;
  /** 👍/👎 in the footer (the chat's; none where the answer is only shown). */
  rating?: React.ReactNode;
  /** Copy, share and retry under the answer (false: shown read-only, as in the review). */
  actions?: boolean;
}) {
  const content = useRef<HTMLDivElement>(null);
  const segments = segmentsOf(message);
  const text = textOf(message);
  // The n-th reasoning part took reasoningMs[n].
  const reasoning = message.parts.filter((part) => part.type === "reasoning");
  const timeOf = (part: StepPart) => {
    const index = reasoning.indexOf(part as never);
    return index >= 0 ? message.metadata?.reasoningMs?.[index] : undefined;
  };
  if (segments.length === 0) {
    return streaming ? (
      <Message>
        <MessageContent>
          <ThinkingLine />
        </MessageContent>
      </Message>
    ) : null;
  }
  return (
    <Message>
      <MessageContent ref={content} className="gap-3">
        {segments.map((segment, index) => {
          if (segment.kind === "text") {
            return <Markdown key={index} streaming={streaming && segment.last}>{segment.text}</Markdown>;
          }
          const tools = segment.parts.filter(isToolPart);
          return (
            <div key={index} className="flex min-w-0 flex-col gap-3">
              <div data-share-skip className="contents">
                <ChainOfThought
                  parts={segment.parts}
                  streaming={streaming}
                  active={streaming && index === segments.length - 1}
                  timeOf={timeOf}
                />
              </div>
              {tools.map((part) => {
                const preview = previewOf(message, part.toolCallId);
                if (preview && "approval" in part && part.approval) {
                  // Mirrors what the API keeps: a newer message declines what was left waiting.
                  const state =
                    part.state === "approval-requested"
                      ? last
                        ? "waiting"
                        : "skipped"
                      : part.state === "output-denied" || part.approval.approved === false
                        ? "denied"
                        : part.state === "output-error"
                          ? "failed"
                          : "approved";
                  return (
                    <ApprovalCard
                      key={part.toolCallId}
                      preview={preview}
                      state={state}
                      error={part.state === "output-error" ? part.errorText : undefined}
                      disabled={busy}
                      onAnswer={(approved) => onAnswer(part.approval!.id, approved)}
                    />
                  );
                }
                return part.state === "output-available" ? (
                  <ToolResult key={part.toolCallId} name={toolNameOf(part)} output={part.output} />
                ) : null;
              })}
            </div>
          );
        })}
        {actions && !streaming && text && (
          <MessageFooter data-share-skip className={cn("gap-0.5 px-0")}>
            <CopyButton text={text} />
            {/* Not with a change waiting: its Recusar/Aprovar would go in the picture. */}
            {!message.parts.some((part) => isToolPart(part) && part.state === "approval-requested") && (
              <ShareAnswerButton question={question} source={() => content.current} />
            )}
            {rating}
            {onRetry && (
              <Tooltip>
                <TooltipTrigger render={<Button variant="ghost" size="icon-sm" aria-label="Gerar de novo" disabled={busy} onClick={onRetry} />}>
                  <RefreshCw />
                </TooltipTrigger>
                <TooltipContent>Gerar de novo</TooltipContent>
              </Tooltip>
            )}
          </MessageFooter>
        )}
      </MessageContent>
    </Message>
  );
}
