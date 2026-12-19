"use client";

import { useEffect, useState, type ComponentProps } from "react";
import { ArrowBigUpDash, Eye, EyeOff, Lock } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

/** Whether Caps Lock is on, from the last key pressed anywhere. */
function useCapsLock() {
  const [on, setOn] = useState(false);
  useEffect(() => {
    // Autofill (Chrome, password managers) fires plain `Event`s named keydown/keyup,
    // without `getModifierState`: those say nothing about Caps Lock.
    const read = (event: KeyboardEvent) => {
      if (typeof event.getModifierState === "function") setOn(event.getModifierState("CapsLock"));
    };
    window.addEventListener("keydown", read);
    window.addEventListener("keyup", read);
    return () => {
      window.removeEventListener("keydown", read);
      window.removeEventListener("keyup", read);
    };
  }, []);
  return on;
}

/** The login's password field: a lock on the left, show/hide and a Caps Lock warning on the right. */
export function PasswordInput({ disabled, className, ...props }: Omit<ComponentProps<typeof Input>, "type">) {
  const [shown, setShown] = useState(false);
  const capsLockOn = useCapsLock();

  return (
    <div className="relative">
      <Lock className="absolute left-3 top-1/2 -translate-y-1/2 transform text-muted-foreground" size={18} />
      <Input
        type={shown ? "text" : "password"}
        className={cn("pl-10 pr-10", capsLockOn && "pr-16", className)}
        autoComplete="off"
        disabled={disabled}
        {...props}
      />
      <button
        type="button"
        onClick={() => setShown(!shown)}
        disabled={disabled}
        className="absolute right-3 top-1/2 -translate-y-1/2 transform text-muted-foreground"
      >
        {shown ? <EyeOff className="size-5" /> : <Eye className="size-5" />}
        <span className="sr-only">{shown ? "Esconder senha" : "Mostrar senha"}</span>
      </button>
      <TooltipProvider>
        {capsLockOn && (
          <Tooltip>
            <TooltipTrigger
              render={<div className="absolute right-10 top-1/2 -translate-y-1/2 transform text-muted-foreground" />}
            >
              <ArrowBigUpDash className="size-5" />
            </TooltipTrigger>
            <TooltipContent side="bottom">
              <p>Caps Lock está ativado</p>
            </TooltipContent>
          </Tooltip>
        )}
      </TooltipProvider>
    </div>
  );
}
