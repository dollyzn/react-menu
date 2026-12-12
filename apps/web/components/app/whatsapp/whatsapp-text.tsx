import type { ReactNode } from "react";

const MARKS: Partial<Record<string, (text: ReactNode, key: number) => ReactNode>> = {
  "*": (text, key) => <strong key={key}>{text}</strong>,
  _: (text, key) => <em key={key}>{text}</em>,
  "~": (text, key) => <s key={key}>{text}</s>,
};

/**
 * A marked span as WhatsApp reads it: the mark at a word's edge (never inside
 * a word, a link or an id like `joao_da_silva`), with no space just inside it.
 */
const SPAN = String.raw`(?<![\p{L}\p{N}_*~])(\*(?!\s)[^*\n]+?(?<!\s)\*|_(?!\s)[^_\n]+?(?<!\s)_|~(?!\s)[^~\n]+?(?<!\s)~)(?![\p{L}\p{N}])`;
const SPLIT = new RegExp(SPAN, "gu");

/**
 * A WhatsApp message's text as the customer reads it: *bold*, _italic_ and
 * ~strike~ inside a line; everything else plain text (never HTML). Line
 * breaks need `whitespace-pre-line` on the parent.
 */
export function WhatsAppText({ text }: { text: string }) {
  return (
    <>
      {text.split(SPLIT).map((part, index) => {
        // split() puts the captured spans at odd places.
        const mark = index % 2 === 1 ? MARKS[part[0]] : undefined;
        return mark ? (
          mark(part.slice(1, -1), index)
        ) : (
          <span key={index}>{part}</span>
        );
      })}
    </>
  );
}

/** The same text without its marks, on one line: for previews (a list row, a notification). */
export function plainWhatsApp(text: string) {
  return text
    .replace(SPLIT, (span: string) => span.slice(1, -1))
    .replace(/\s*\n+\s*/g, " · ")
    .trim();
}
