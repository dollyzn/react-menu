"use client";

import { useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react-sync";
import { toast } from "sonner";
import { ArrowLeft, ArrowRight, Check, ChevronDown, Copy, ShieldCheck, Smartphone } from "lucide-react";
import { CodeInput } from "@/components/app/auth/code-input";
import { Button } from "@/components/ui/button";
import { Confetti, type ConfettiRef } from "@/components/ui/confetti";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { useSession } from "@/contexts/session-provider";
import { useEnableTwoFactorMutation, useSetupTwoFactorMutation } from "@/redux/features/account/accountApi";
import { cn } from "@/lib/utils";
import { getErrorMessage } from "@/utils/get-error-message";
import { RecoveryCodes } from "./recovery-codes";
import { APPS, PeriodRing, QrFrame, STEPS, Stepper, grouped, usePeriodLeft, type Step } from "./setup-parts";

/**
 * Turns on the authenticator app: scan, confirm with a code, keep the
 * recovery codes. Keep it mounted while open: enabling flips the card to
 * "Ativo" behind it, and the codes are shown only here.
 */
export function TwoFactorSetupDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { verify } = useSession();
  const reduceMotion = useReducedMotion();
  const confetti = useRef<ConfettiRef>(null);
  const [step, setStep] = useState<Step>("scan");
  const [code, setCode] = useState("");
  const [shake, setShake] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [showKey, setShowKey] = useState(false);
  const [copied, setCopied] = useState(false);
  const [codes, setCodes] = useState<string[]>([]);
  const [kept, setKept] = useState(false);
  const [password, setPassword] = useState("");
  const [setup, setupResult] = useSetupTwoFactorMutation();
  const [enable, enabling] = useEnableTwoFactorMutation();
  const secret = setupResult.data;
  const periodLeft = usePeriodLeft(open && step === "verify");
  const index = STEPS.findIndex((item) => item.id === step);

  const changeOpen = (next: boolean) => {
    if (!next && step === "codes") {
      // The recovery codes show only here: Esc, the overlay or ✕ wait for
      // "Guardei" (closing then means "done").
      if (!kept) {
        toast.warning("Guarde os códigos de recuperação antes de fechar.");
        return;
      }
      void verify();
    }
    onOpenChange(next);
  };

  /** The password first; then a new secret to scan. */
  const start = async (event: React.FormEvent) => {
    event.preventDefault();
    try {
      await setup({ password }).unwrap();
      setPassword("");
    } catch {
      // Shown under the field (setupResult.error).
    }
  };

  const confirm = async (value: string) => {
    setError(null);
    try {
      const { recoveryCodes } = await enable({ code: value }).unwrap();
      setCodes(recoveryCodes);
      setStep("codes");
      if (!reduceMotion) void confetti.current?.fire({ particleCount: 120, spread: 75, origin: { y: 0.35 } });
    } catch (err) {
      setError(getErrorMessage(err, "Código inválido."));
      setCode("");
      setShake((n) => n + 1);
    }
  };

  const copySecret = async () => {
    if (!secret) return;
    try {
      await navigator.clipboard.writeText(secret.secret);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error("Não foi possível copiar.");
    }
  };

  const slide = {
    initial: { opacity: 0, x: reduceMotion ? 0 : 20 },
    animate: { opacity: 1, x: 0 },
    exit: { opacity: 0, x: reduceMotion ? 0 : -20 },
    transition: { duration: 0.2 },
  };

  return (
    <Dialog
      open={open}
      onOpenChange={changeOpen}
      // Fresh once closed (not while it fades out).
      onOpenChangeComplete={(next) => {
        if (next) return;
        setStep("scan");
        setCode("");
        setError(null);
        setShowKey(false);
        setCopied(false);
        setCodes([]);
        setKept(false);
        setPassword("");
        setupResult.reset();
      }}
    >
      <DialogContent className="sm:max-w-lg">
        <Confetti ref={confetti} manualstart className="pointer-events-none fixed inset-0 z-[60] size-full" />
        <DialogHeader>
          <div className="flex items-center gap-3">
            <span className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-linear-to-br from-primary to-primary/70 text-primary-foreground shadow-sm shadow-primary/30">
              {step === "codes" ? <ShieldCheck aria-hidden /> : <Smartphone aria-hidden />}
            </span>
            <div className="flex min-w-0 flex-col gap-0.5">
              <DialogTitle>App autenticador</DialogTitle>
              <DialogDescription>Um código novo a cada 30 segundos, mesmo sem internet no celular.</DialogDescription>
            </div>
          </div>
          <Stepper current={index} />
        </DialogHeader>
        <DialogBody>
          {/* The steps slide sideways: clip them here (no horizontal scroll, and
              never overflow on DialogContent). */}
          <div className="-mx-3 overflow-x-clip px-3">
          <AnimatePresence mode="wait" initial={false}>
            {step === "scan" && !secret && (
              <motion.form key="password" {...slide} onSubmit={start} className="flex flex-col gap-4">
                <p className="text-sm text-muted-foreground">
                  Por segurança, confirme a sua senha para ligar o app autenticador nesta conta.
                </p>
                <Field data-invalid={setupResult.isError || undefined}>
                  <FieldLabel htmlFor="setup-2fa-password">Sua senha</FieldLabel>
                  <Input
                    id="setup-2fa-password"
                    type="password"
                    autoComplete="current-password"
                    placeholder="Digite a sua senha"
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                    aria-invalid={setupResult.isError || undefined}
                    autoFocus
                  />
                  {setupResult.isError && (
                    <FieldError errors={[{ message: getErrorMessage(setupResult.error, "Não foi possível começar.") }]} />
                  )}
                </Field>
                <Button type="submit" size="lg" loading={setupResult.isLoading} disabled={!password}>
                  Continuar <ArrowRight data-icon="inline-end" />
                </Button>
              </motion.form>
            )}

            {step === "scan" && secret && (
              <motion.div key="scan" {...slide} className="flex flex-col gap-5">
                <div className="grid items-center gap-5 sm:grid-cols-[auto_1fr]">
                  <QrFrame uri={secret?.uri ?? null} />
                  <ol className="flex flex-col gap-3 text-sm">
                    {[
                      "Abra o app autenticador no celular.",
                      <>Toque em <strong>+</strong> para adicionar uma conta.</>,
                      "Aponte a câmera para este QR code.",
                    ].map((text, i) => (
                      <li key={i} className="flex items-start gap-2.5">
                        <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-primary/10 text-[11px] font-semibold text-primary">
                          {i + 1}
                        </span>
                        <span className="text-muted-foreground [&_strong]:text-foreground">{text}</span>
                      </li>
                    ))}
                  </ol>
                </div>

                <div className="flex flex-wrap justify-center gap-1.5" aria-label="Apps compatíveis">
                  {APPS.map((app) => (
                    <span key={app} className="rounded-full border bg-muted/40 px-2.5 py-0.5 text-xs text-muted-foreground">
                      {app}
                    </span>
                  ))}
                </div>

                <div className="rounded-xl border">
                  <button
                    type="button"
                    onClick={() => setShowKey((value) => !value)}
                    aria-expanded={showKey}
                    className="flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2.5 text-left text-sm outline-none hover:bg-muted/40 focus-visible:ring-3 focus-visible:ring-ring/50"
                  >
                    Não consegue escanear? Digite a chave
                    <ChevronDown aria-hidden className={cn("size-4 text-muted-foreground transition-transform", showKey && "rotate-180")} />
                  </button>
                  <AnimatePresence initial={false}>
                    {showKey && secret && (
                      <motion.div
                        initial={{ height: 0, opacity: 0 }}
                        animate={{ height: "auto", opacity: 1 }}
                        exit={{ height: 0, opacity: 0 }}
                        className="overflow-hidden"
                      >
                        <div className="flex items-center gap-2 border-t px-3 py-2.5">
                          <code className="min-w-0 flex-1 font-mono text-sm tracking-wide break-all" aria-label="Chave do app autenticador">
                            {grouped(secret.secret)}
                          </code>
                          <Button type="button" size="sm" variant="secondary" onClick={() => void copySecret()}>
                            {copied ? <Check data-icon="inline-start" /> : <Copy data-icon="inline-start" />}
                            {copied ? "Copiada" : "Copiar"}
                          </Button>
                        </div>
                        <p className="px-3 pb-2.5 text-xs text-muted-foreground">Tipo: baseada em tempo (TOTP), 6 dígitos.</p>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>

                <Button type="button" size="lg" onClick={() => setStep("verify")}>
                  Já adicionei no app <ArrowRight data-icon="inline-end" />
                </Button>
              </motion.div>
            )}

            {step === "verify" && (
              <motion.div key="verify" {...slide} className="flex flex-col items-center gap-5 py-2 text-center">
                <div className="flex flex-col gap-1">
                  <p className="font-medium">Digite o código que o app mostra agora</p>
                  <PeriodRing left={periodLeft} />
                </div>
                <CodeInput
                  value={code}
                  onChange={(value) => {
                    setCode(value);
                    setError(null);
                  }}
                  onComplete={(value) => void confirm(value)}
                  state={error ? "error" : "idle"}
                  shake={shake}
                  disabled={enabling.isLoading}
                  autoFocus
                />
                <div className="flex min-h-5 items-center justify-center text-sm" aria-live="polite">
                  {enabling.isLoading ? (
                    <span className="flex items-center gap-2 text-muted-foreground">
                      <Spinner aria-hidden /> Verificando…
                    </span>
                  ) : error ? (
                    <FieldError errors={[{ message: `${error} Use o código atual do app.` }]} />
                  ) : null}
                </div>
                <Button type="button" variant="ghost" onClick={() => setStep("scan")} disabled={enabling.isLoading}>
                  <ArrowLeft data-icon="inline-start" /> Voltar ao QR code
                </Button>
              </motion.div>
            )}

            {step === "codes" && (
              <motion.div key="codes" {...slide} className="flex flex-col gap-4">
                <div className="flex items-center gap-3 rounded-xl border border-success/30 bg-success/10 p-3">
                  <motion.span
                    initial={{ scale: 0 }}
                    animate={{ scale: 1 }}
                    transition={{ type: "spring", stiffness: 420, damping: 16, delay: 0.1 }}
                    className="flex size-9 shrink-0 items-center justify-center rounded-full bg-success text-success-foreground"
                  >
                    <Check aria-hidden />
                  </motion.span>
                  <div className="min-w-0">
                    <p className="text-sm font-semibold">App autenticador ativado!</p>
                    <p className="text-xs text-muted-foreground">Nos próximos logins, use o código do app.</p>
                  </div>
                </div>
                <RecoveryCodes codes={codes} kept={kept} onKeptChange={setKept} onDone={() => changeOpen(false)} />
              </motion.div>
            )}
          </AnimatePresence>
          </div>
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}
