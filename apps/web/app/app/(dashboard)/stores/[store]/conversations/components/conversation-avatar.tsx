import { Avatar, AvatarBadge, AvatarFallback } from "@/components/ui/avatar";
import { cn } from "@/lib/utils";

/** Up to two initials of a WhatsApp profile's name; a phone icon's worth without one. */
export function initialsOf(name: string | null) {
  const words = (name ?? "").replace(/[^\p{L}\s]/gu, " ").trim().split(/\s+/).filter(Boolean);
  if (!words.length) return "?";
  return (words[0][0] + (words.length > 1 ? words.at(-1)![0] : "")).toUpperCase();
}

/** The customer's initials on the WhatsApp tone; a dot while a person has the conversation. */
export function ConversationAvatar({
  name,
  waiting = false,
  size = "default",
  className,
}: {
  name: string | null;
  waiting?: boolean;
  size?: "default" | "lg";
  className?: string;
}) {
  return (
    <Avatar size={size === "lg" ? "lg" : "default"} className={cn(size === "lg" ? "size-16" : "size-11", className)}>
      <AvatarFallback className={cn("bg-whatsapp/15 font-semibold text-whatsapp", size === "lg" && "text-xl")}>
        {initialsOf(name)}
      </AvatarFallback>
      {waiting && (
        <AvatarBadge className="bg-warning">
          <span className="sr-only">Esperando alguém da equipe</span>
        </AvatarBadge>
      )}
    </Avatar>
  );
}
