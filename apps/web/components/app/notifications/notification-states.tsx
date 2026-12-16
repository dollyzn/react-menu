import { Bell, CheckCheck } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";

/** What the bell shows with nothing to list (all, or no unread left). */
export function EmptyState({ unread }: { unread: boolean }) {
  return (
    <div className="flex flex-col items-center justify-center px-6 py-12 text-center">
      <div className="relative mb-4">
        <div className="flex size-14 items-center justify-center rounded-2xl bg-muted">
          {unread ? <CheckCheck className="size-6 text-success" /> : <Bell className="size-6 text-muted-foreground" />}
        </div>
      </div>
      <h4 className="mb-1 text-sm font-semibold">{unread ? "Tudo em dia" : "Nenhuma notificação"}</h4>
      <p className="max-w-64 text-xs text-muted-foreground">
        {unread
          ? "Você já viu todas as notificações."
          : "Novos pedidos e avisos das suas lojas aparecem aqui assim que chegarem."}
      </p>
    </div>
  );
}

export function NotificationSkeleton() {
  return (
    <div className="flex flex-col gap-4 p-4" aria-busy>
      {Array.from({ length: 3 }).map((_, i) => (
        <div key={i} className="flex items-start gap-3">
          <Skeleton className="size-9 rounded-xl" />
          <div className="flex flex-1 flex-col gap-2">
            <Skeleton className="h-3.5 w-2/3" />
            <Skeleton className="h-3 w-full" />
          </div>
        </div>
      ))}
    </div>
  );
}
