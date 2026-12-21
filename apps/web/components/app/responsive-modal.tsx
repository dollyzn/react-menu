"use client";

import * as React from "react";
import { XIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerHeader,
  DrawerTitle,
} from "@/components/ui/drawer";
import { useBackToClose } from "@/hooks/use-back-to-close";
import { useIsMobile } from "@/hooks/use-is-mobile";
import { cn } from "@/lib/utils";

interface ResponsiveModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** After the open/close animation (both the dialog and the drawer). */
  onOpenChangeComplete?: (open: boolean) => void;
  title: React.ReactNode;
  description?: React.ReactNode;
  /** Visually hide the header (it stays available to screen readers). */
  hideHeader?: boolean;
  /**
   * false: a press outside (or dragging the drawer down) doesn't close it;
   * only its own buttons do. For flows a stray tap must not lose.
   */
  dismissible?: boolean;
  className?: string;
  children: React.ReactNode;
}

/**
 * Bottom drawer on phones, centered dialog on larger screens. On phones the
 * back button closes the drawer (`useBackToClose`); one that isn't
 * dismissible keeps it from doing anything.
 */
export function ResponsiveModal({
  open,
  onOpenChange,
  onOpenChangeComplete,
  title,
  description,
  hideHeader,
  dismissible = true,
  className,
  children,
}: ResponsiveModalProps) {
  const isMobile = useIsMobile();
  // Not dismissible: back does nothing (its entry comes back), rather than
  // closing the drawer under it.
  useBackToClose(open && isMobile, () => {
    if (dismissible) onOpenChange(false);
  });

  if (isMobile) {
    return (
      <Drawer
        open={open}
        onOpenChange={onOpenChange}
        onOpenChangeComplete={onOpenChangeComplete}
        dismissible={dismissible}
      >
        <DrawerContent className={cn("max-h-[92svh]", className)}>
          <DrawerHeader className={cn("pb-4", hideHeader && "sr-only")}>
            <DrawerTitle>{title}</DrawerTitle>
            {description && <DrawerDescription>{description}</DrawerDescription>}
          </DrawerHeader>
          <div className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain">{children}</div>
        </DrawerContent>
      </Drawer>
    );
  }

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      onOpenChangeComplete={onOpenChangeComplete}
      disablePointerDismissal={!dismissible}
    >
      <DialogContent
        showCloseButton={false}
        className={cn("gap-0 overflow-hidden p-0 sm:max-w-lg", className)}
      >
        <DialogHeader className={cn("p-4 pr-14 pb-2", hideHeader && "sr-only")}>
          <DialogTitle>{title}</DialogTitle>
          {description && <DialogDescription>{description}</DialogDescription>}
        </DialogHeader>
        {/* Only the content scrolls; sticky footers inside it stay visible. */}
        <div className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain">{children}</div>
        <DialogClose
          render={
            <Button
              variant="secondary"
              size="icon-sm"
              className="absolute top-3 right-3 z-10 rounded-full bg-background/80 shadow-sm backdrop-blur"
            />
          }
          aria-label="Fechar"
        >
          <XIcon />
        </DialogClose>
      </DialogContent>
    </Dialog>
  );
}
