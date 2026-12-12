"use client";

import type { LucideIcon } from "lucide-react";
import { Card, CardAction, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { cn } from "@/lib/utils";

/**
 * One thing the store's number does (the attendant, order notices, the
 * history sign-in), as a card of the WhatsApp tab: its icon and title, what
 * it does in a line or two, its switch at the top right, then its details.
 */
export function WhatsAppFeatureCard({
  id,
  icon: Icon,
  title,
  description,
  active,
  control,
  footer,
  children,
}: {
  id: string;
  icon: LucideIcon;
  title: string;
  description: React.ReactNode;
  /** On: the icon takes WhatsApp's green. */
  active: boolean;
  control?: React.ReactNode;
  footer?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <Card role="region" aria-labelledby={id} className="min-w-0">
      <CardHeader>
        <CardTitle>
          {/* A heading, so screen readers move through the tab by them. */}
          <h3 id={id} className="flex items-center gap-2.5 font-semibold">
          <span
            className={cn(
              "flex size-8 shrink-0 items-center justify-center rounded-lg transition-colors",
              active ? "bg-whatsapp/15 text-whatsapp" : "bg-muted text-muted-foreground"
            )}
            aria-hidden
          >
            <Icon className="size-4" />
          </span>
          {title}
          </h3>
        </CardTitle>
        <CardDescription className="text-pretty">{description}</CardDescription>
        {/* Level with the title (its icon is 32px). */}
        {control && <CardAction className="mt-1.5">{control}</CardAction>}
      </CardHeader>
      <CardContent className="flex flex-col gap-3">{children}</CardContent>
      {footer && <CardFooter className="flex-wrap gap-x-3 gap-y-2">{footer}</CardFooter>}
    </Card>
  );
}
