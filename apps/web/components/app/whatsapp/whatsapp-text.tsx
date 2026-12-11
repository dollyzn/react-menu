import type { ReactNode } from "react";

const MARKS: Partial<Record<string, (text: ReactNode, key: number) => ReactNode>> = {
  "*": (text, key) => <strong key={key}>{text}</strong>,
  _: (text, key) => <em key={key}>{text}</em>,
  "~": (text, key) => <s key={key}>{text}</s>,
};

/**
 * A WhatsApp message's text as the customer reads it: *bold*, _italic_ and
 * ~strike~ inside a line; everything else plain text (never HTML). Line
 * breaks need `whitespace-pre-line` on the parent.
 */
export function WhatsAppText({ text }: { text: string }) {
  return (
    <>
      {text.split(/(\*[^*\n]+\*|_[^_\n]+_|~[^~\n]+~)/g).map((part, index) => {
        const mark = MARKS[part[0]];
        return mark && part.length > 2 && part.endsWith(part[0]) ? (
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
    .replace(/(\*|_|~)([^*_~\n]+)\1/g, "$2")
    .replace(/\s*\n+\s*/g, " · ")
    .trim();
}
