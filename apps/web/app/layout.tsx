import "@/styles/globals.css";

import type { Metadata, Viewport } from "next";

import { headers } from "next/headers";
import { ThemeProvider } from "@wrksz/themes/next";
import { ReduxProvider } from "@/contexts/redux-provider";
import { SessionProvider } from "@/contexts/session-provider";
import { PushProvider } from "@/contexts/push-provider";

import { AppToaster } from "@/components/app/app-toaster";
import { fontEmoji, fontMono, fontSans } from "@/lib/fonts";
import { cn } from "@/lib/utils";
import { env } from "@/lib/env";
import { TooltipProvider } from "@/components/ui/tooltip";
import { ServiceWorkerRegistrar } from "@/components/app/pwa/service-worker-registrar";
import { HeadScripts } from "@/components/app/head-scripts";
import { PendingWritesGuard } from "@/components/app/pending-writes-guard";
import { ThemeColorSync } from "@/components/app/theme-color-sync";
import { KeyboardWatcher } from "@/components/app/keyboard-watcher";
import { WebVitals } from "@/components/app/web-vitals";
import { THEME_COLORS } from "@/lib/theme-colors";

const DESCRIPTION =
  "Cardápio digital e pedidos para restaurantes: pedido pelo celular, retirada no balcão, PDV e tela da cozinha.";

export const metadata: Metadata = {
  title: {
    default: "React Menu",
    template: "%s | React Menu",
  },
  applicationName: "React Menu",
  generator: "Next.js",
  metadataBase: new URL(env.NEXT_PUBLIC_APP_URL),
  description: DESCRIPTION,
  keywords: [
    "cardápio digital",
    "pedido online",
    "retirada no balcão",
    "PDV",
    "KDS",
    "restaurante",
    "pastelaria",
    "open source",
  ],
  authors: [
    {
      name: 'Natã "dollyzn" Santos',
      url: "https://github.com/dollyzn",
    },
  ],
  creator: 'Natã "dollyzn" Santos',
  category: "food",
  robots: {
    index: true,
    follow: true,
    googleBot: { index: true, follow: true, "max-image-preview": "large", "max-snippet": -1, "max-video-preview": -1 },
  },
  openGraph: {
    type: "website",
    locale: "pt_BR",
    url: env.NEXT_PUBLIC_APP_URL,
    title: "React Menu",
    description: DESCRIPTION,
    siteName: "React Menu",
    images: [{ url: "/banner.jpg", alt: "React Menu" }],
  },
  twitter: {
    card: "summary_large_image",
    title: "React Menu",
    description: DESCRIPTION,
    images: ["/banner.jpg"],
  },
  icons: {
    icon: "/favicon.ico",
    apple: "/icons/apple-touch-icon.png",
  },
  appleWebApp: {
    capable: true,
    title: "Cardápio",
    statusBarStyle: "default",
  },
  formatDetection: { telephone: false },
};

export const viewport: Viewport = {
  // The on-screen keyboard shrinks the page (Android): bottom drawers and
  // bars stay above it and come back down when it closes.
  interactiveWidget: "resizes-content",
  // The page's background, by the system's scheme until the site's theme is
  // known; ThemeColorSync then follows the theme chosen on the site.
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: THEME_COLORS.light },
    { media: "(prefers-color-scheme: dark)", color: THEME_COLORS.dark },
  ],
};

interface RootLayoutProps {
  children: React.ReactNode;
}

export default async function RootLayout({ children }: RootLayoutProps) {
  // This request's CSP nonce (proxy.ts) for the scripts we inline.
  const requestHeaders = await headers();
  const nonce = requestHeaders.get("x-nonce") ?? undefined;
  // The staff panel (proxy.ts marks it) isn't translated by the browser, its
  // dialogs and toasts included (they render outside the panel's own tree).
  const panel = requestHeaders.get("x-panel") === "1";
  return (
    <html
      lang="pt-BR"
      translate={panel ? "no" : undefined}
      data-scroll-behavior="smooth"
      suppressHydrationWarning
      className={cn(
        "font-sans antialiased",
        fontSans.variable,
        fontMono.variable,
        fontEmoji.variable
      )}
    >
      <body className="min-h-screen bg-background">
        <ThemeProvider
          attribute="class"
          defaultTheme="system"
          enableSystem
          disableTransitionOnChange
          nonce={nonce}
        >
          <HeadScripts nonce={nonce} />
          <ReduxProvider>
            <PushProvider>
              <SessionProvider>
                <TooltipProvider>{children}</TooltipProvider>
                {/* On phones toasts sit above the fixed bottom bars ("Ver sacola",
                    "Comanda") instead of covering them. */}
                <AppToaster closeButton richColors mobileOffset={{ bottom: "6rem" }} />
                <ServiceWorkerRegistrar />
                <PendingWritesGuard />
                <ThemeColorSync />
                <KeyboardWatcher />
                <WebVitals />
              </SessionProvider>
            </PushProvider>
          </ReduxProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
