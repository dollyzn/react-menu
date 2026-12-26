import { Icons } from "@/components/app/icons";
import { cn } from "@/lib/utils";

/** The card around every state: WhatsApp's mark, a title and what it is about. */
export function WhatsAppPanel({
  id,
  title,
  description,
  className,
  children,
}: {
  id: string;
  title: string;
  description: React.ReactNode;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <section className={cn("rounded-2xl border bg-card p-4 shadow-xs sm:p-5", className)} aria-labelledby={id}>
      <div className="flex items-start gap-3">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-whatsapp/15 text-whatsapp">
          <Icons.whatsapp className="size-5" />
        </span>
        <div className="min-w-0">
          <h2 id={id} className="font-semibold">
            {title}
          </h2>
          <p className="text-sm text-muted-foreground">{description}</p>
        </div>
      </div>
      <div className="mt-4 flex flex-col gap-3">{children}</div>
    </section>
  );
}
