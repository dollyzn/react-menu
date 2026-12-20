"use client";

import { useEffect, useRef, type ComponentProps } from "react";
import { Toaster } from "@/components/ui/sonner";

/** Mouse events a tap emulates, which sonner reads as hovering the stack. */
const HOVER_EVENTS = ["mouseover", "mouseout", "mousemove"] as const;

/**
 * The app's toasts (sonner). Sonner pauses every toast while the stack is
 * hovered ("expanded"), and on a touch screen a tap emulates that hover with
 * no mouseleave to end it: the toasts stopped closing by themselves and piled
 * up while the staff kept working (each new one paused too). Here a hover
 * only counts from a real mouse; a tap still opens a toast's action and its
 * close button.
 */
export function AppToaster(props: ComponentProps<typeof Toaster>) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const root = ref.current;
    if (!root) return;
    let touch = false;
    // Captured on the window: the pointer's kind is known before the
    // emulated mouse events of the same tap reach the stack.
    const onPointer = (event: PointerEvent) => {
      touch = event.pointerType === "touch";
    };
    // Stopped on the window's capture, before React's root listener sees
    // them: React also derives the stack's mouseenter from the mouseout of
    // the element left (its relatedTarget), outside this wrapper.
    const swallow = (event: Event) => {
      if (!touch) return;
      const { target, relatedTarget } = event as MouseEvent;
      const inStack = (node: EventTarget | null) => node instanceof Node && root.contains(node);
      if (inStack(target) || inStack(relatedTarget)) event.stopPropagation();
    };
    window.addEventListener("pointerdown", onPointer, true);
    window.addEventListener("pointermove", onPointer, true);
    for (const type of HOVER_EVENTS) window.addEventListener(type, swallow, true);
    return () => {
      window.removeEventListener("pointerdown", onPointer, true);
      window.removeEventListener("pointermove", onPointer, true);
      for (const type of HOVER_EVENTS) window.removeEventListener(type, swallow, true);
    };
  }, []);

  return (
    <div ref={ref} className="contents">
      <Toaster {...props} />
    </div>
  );
}
