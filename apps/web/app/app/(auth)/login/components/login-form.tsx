"use client";

import { useSession } from "@/contexts/session-provider";
import { zodResolver } from "@hookform/resolvers/zod";
import { Controller, useForm } from "react-hook-form";
import { useState, useEffect } from "react";
import { ShieldAlert, User } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import Link from "next/link";
import { Field, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import * as z from "zod";
import { AnimatePresence, motion } from "motion/react-sync";
import type { SocialProvider } from "@react-menu/contracts";
import { SocialLogin, type SocialLoginStatus } from "./social-login";
import { TwoFactorStep } from "./two-factor-step";
import { PasswordInput } from "./password-input";
import { usePendingChallenge } from "./use-pending-challenge";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { useLoggingOut } from "@/lib/logout-state";
import { Spinner } from "@/components/ui/spinner";
import { rememberReturnPath } from "@/lib/return-to";
import { enterPanel } from "@/lib/enter-panel";

export const LoginSchema = z.object({
  email: z.email("Insira um e-mail válido").min(1, "Preencha com seu e-mail"),
  password: z.string().min(1, "Informe uma senha"),
});

export type LoginValues = z.infer<typeof LoginSchema>;

export function LoginForm({ socialProviders }: { socialProviders: SocialProvider[] | null }) {
  const { login, confirmedUser } = useSession();

  // A link to the panel opened from another site (an e-mail) may still land
  // here signed in (ADR 0019: the cookie is Lax now, but an older one or a
  // browser's own rules can leave it out of that first request). The session
  // check from this page carries it, so a session found
  // goes on to where the link pointed (`confirmedUser`: asked to the API,
  // never the user remembered in the browser). The target is kept for the
  // tab first (Google leaves the page and comes back without the parameter).
  useEffect(() => {
    rememberReturnPath();
  }, []);
  useEffect(() => {
    if (confirmedUser && !new URLSearchParams(window.location.search).has("etapa")) {
      enterPanel({ replace: true });
    }
  }, [confirmedUser]);

  const [socialStatus, setSocialStatus] = useState<SocialLoginStatus>("idle");
  const { current, show, continueWithCode, shownCodeError, dismiss } = usePendingChallenge();

  const form = useForm<LoginValues>({
    resolver: zodResolver(LoginSchema),
    defaultValues: {
      email: "",
      password: "",
    },
  });
  const { isSubmitting } = form.formState;
  // One sign-in at a time: the Google popup is open (or finishing). It never
  // locks for good: "Cancelar" and a timeout free the form.
  // A sign-out still finishing (another tab, the logout page) locks it too.
  const loggingOut = useLoggingOut();
  const locked = isSubmitting || socialStatus !== "idle" || loggingOut;

  async function onSubmit(data: LoginValues) {
    const { error, twoFactor } = await login({ email: data.email, password: data.password });

    if (twoFactor) {
      show(twoFactor);
    } else if (error) {
      form.setError("email", { type: "manual", message: "" });
      form.setError("password", { type: "manual", message: error });
    } else {
      enterPanel();
    }
  }

  return (
    // The steps slide sideways: clip them (no horizontal scroll), with room
    // for focus rings and the wrong-code shake.
    <div className="-mx-3 overflow-x-clip px-3">
      <AnimatePresence mode="wait" initial={false}>
        {current ? (
          <motion.div
            key="two-factor"
            initial={{ opacity: 0, x: 24 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: 24 }}
            transition={{ duration: 0.2 }}
          >
            <TwoFactorStep
              // Another challenge (a newer sign-in) starts the step over.
              key={current.expiresAt}
              challenge={current}
              onBack={() => {
                dismiss();
                form.resetField("password");
              }}
            />
          </motion.div>
        ) : (
          <motion.div
            key="password"
            className="grid gap-6"
            initial={{ opacity: 0, x: -24 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: -24 }}
            transition={{ duration: 0.2 }}
          >
            {shownCodeError && (
              <Alert variant="destructive">
                <ShieldAlert />
                <AlertTitle>Login com o Google não concluído</AlertTitle>
                <AlertDescription>{shownCodeError}</AlertDescription>
              </Alert>
            )}
            <form onSubmit={form.handleSubmit(onSubmit)} noValidate>
              <FieldGroup className="pb-6">
                <Controller
                  name="email"
                  control={form.control}
                  render={({ field, fieldState }) => (
                    <Field data-invalid={fieldState.invalid}>
                      <FieldLabel htmlFor="login-email">E-mail</FieldLabel>
                      <div className="relative">
                        <User
                          className="absolute left-3 top-1/2 -translate-y-1/2 transform text-muted-foreground"
                          size={18}
                        />
                        <Input
                          id="login-email"
                          type="email"
                          autoComplete="username"
                          inputMode="email"
                          placeholder="Seu e-mail de acesso"
                          className="pl-10"
                          aria-invalid={fieldState.invalid}
                          {...field}
                          disabled={locked}
                        />
                      </div>
                      {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
                    </Field>
                  )}
                />

                <Controller
                  name="password"
                  control={form.control}
                  render={({ field, fieldState }) => (
                    <Field data-invalid={fieldState.invalid}>
                      <div className="flex w-full items-center justify-between gap-2">
                        <FieldLabel htmlFor="login-password">Senha</FieldLabel>
                        <Link
                          href="/app/forgot-password"
                          className="text-xs text-primary underline-offset-4 hover:underline"
                        >
                          Esqueceu a senha?
                        </Link>
                      </div>
                      <PasswordInput
                        id="login-password"
                        placeholder="Sua senha"
                        aria-invalid={fieldState.invalid}
                        {...field}
                        disabled={locked}
                      />
                      {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
                    </Field>
                  )}
                />
              </FieldGroup>

              <Button
                type="submit"
                size="lg"
                className="w-full cursor-pointer"
                loading={isSubmitting}
                disabled={socialStatus !== "idle" || loggingOut}
              >
                Entrar
              </Button>
              {loggingOut && (
                <p role="status" className="mt-3 flex items-center justify-center gap-2 text-sm text-muted-foreground">
                  <Spinner aria-hidden /> Encerrando a sessão anterior…
                </p>
              )}
            </form>

            <SocialLogin
              providers={socialProviders}
              disabled={isSubmitting || loggingOut}
              onStatusChange={setSocialStatus}
              onTwoFactor={() => void continueWithCode()}
            />
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
