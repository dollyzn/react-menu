import { Avatar, AvatarBadge, AvatarFallback } from "@/components/ui/avatar";
import { initialsOf } from "@/lib/initials";
import { cn } from "@/lib/utils";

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
