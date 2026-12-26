import { Bell, BellRing } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { useReadyAlert } from "../_lib/use-ready-alert";

/** "Avisar quando ficar pronto", or how this device will be told and "Não avisar". */
export function ReadyAlertButton({ alert: readyAlert }: { alert: ReturnType<typeof useReadyAlert> }) {
  return (
    <div className="mt-4">
      {readyAlert.armed ? (
        <div className="flex flex-col items-center gap-1">
          <p role="status" className="inline-flex items-start gap-1.5 text-left text-sm text-success">
            <BellRing className="mt-0.5 size-4 shrink-0" />
            {readyAlert.mode === "push"
              ? "Vamos te avisar quando ficar pronto, mesmo com o celular bloqueado."
              : "Vamos te avisar por aqui: deixe esta página aberta."}
          </p>
          <Button variant="link" size="xs" className="text-muted-foreground" onClick={() => void readyAlert.disarm()}>
            Não avisar
          </Button>
        </div>
      ) : (
        <Button
          variant="outline"
          className="rounded-full"
          loading={readyAlert.arming}
          onClick={() => void readyAlert.arm()}
        >
          <Bell /> Avisar quando ficar pronto
        </Button>
      )}
    </div>
  );
}
