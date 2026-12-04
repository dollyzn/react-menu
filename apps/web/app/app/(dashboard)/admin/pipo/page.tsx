"use client";

import { Suspense, useState } from "react";
import { BarChart3, ShieldAlert, ThumbsUp, Users } from "lucide-react";
import { Tabs as TabsPrimitive } from "@base-ui/react/tabs";
import { PageHeader } from "@/components/app/layout/page-header";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useSession } from "@/contexts/session-provider";
import { useHydrated } from "@/hooks/use-hydrated";
import { useQueryParam } from "@/hooks/use-query-param";
import { FEEDBACK_RETENTION_DAYS } from "@/lib/assistant-feedback";
import { FeedbackSheet } from "./components/feedback-sheet";
import { FeedbackTab } from "./components/feedback-tab";
import { OverviewTab } from "./components/overview-tab";
import { UsageTab } from "./components/usage-tab";

const TABS = [
  { value: "visao-geral", label: "Visão geral", icon: BarChart3 },
  { value: "avaliacoes", label: "Avaliações", icon: ThumbsUp },
  { value: "uso", label: "Uso", icon: Users },
] as const;
type Tab = (typeof TABS)[number]["value"];
const isTab = (value: string | null): value is Tab => TABS.some((tab) => tab.value === value);

const TAB_CLASS =
  "flex flex-col gap-4 text-base animate-in fade-in-0 duration-300 ease-out data-[activation-direction=right]:slide-in-from-right-4 data-[activation-direction=left]:slide-in-from-left-4 motion-reduce:animate-none";

function PipoAdmin() {
  const [tabParam, setTabParam] = useQueryParam("aba");
  const tab: Tab = isTab(tabParam) ? tabParam : "visao-geral";
  // The open rating is in the URL too: a link to it can be shared in the team.
  const [opened, setOpened] = useQueryParam("avaliacao");
  // The reviews' table loads on its first visit, then keeps its state.
  const [reviewsVisited, setReviewsVisited] = useState(tab === "avaliacoes");
  if (tab === "avaliacoes" && !reviewsVisited) setReviewsVisited(true);

  return (
    <>
      <Tabs value={tab} onValueChange={(value) => setTabParam(value === "visao-geral" ? null : String(value))} className="gap-4">
        <div className="-mx-4 overflow-x-auto px-4 [scrollbar-width:none] md:mx-0 md:px-0">
          <TabsList variant="line" className="relative w-max min-w-full justify-start border-b">
            {TABS.map(({ value, label, icon: Icon }) => (
              <TabsTrigger
                key={value}
                value={value}
                className="flex-none px-3 transition-colors after:hidden data-active:text-primary dark:data-active:text-primary"
              >
                <Icon className="max-sm:hidden" />
                {label}
              </TabsTrigger>
            ))}
            <TabsPrimitive.Indicator className="absolute bottom-[-1px] left-0 h-0.5 w-(--active-tab-width) translate-x-(--active-tab-left) rounded-full bg-primary transition-[translate,width] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none" />
          </TabsList>
        </div>
        <TabsContent value="visao-geral" className={TAB_CLASS}>
          <OverviewTab onReview={() => setTabParam("avaliacoes")} />
        </TabsContent>
        <TabsContent value="avaliacoes" keepMounted={reviewsVisited} className={TAB_CLASS}>
          <FeedbackTab onOpen={(id) => setOpened(id)} />
        </TabsContent>
        <TabsContent value="uso" className={TAB_CLASS}>
          <UsageTab />
        </TabsContent>
      </Tabs>
      <FeedbackSheet id={opened} onClose={() => setOpened(null)} />
    </>
  );
}

/**
 * Super users: Pipo's quality across stores (the 👍/👎 with the answers,
 * their review) and who uses it the most. The API refuses anyone else; this
 * only says so instead of an empty screen.
 */
export default function PipoAdminPage() {
  const { user } = useSession();
  const hydrated = useHydrated();

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-4 p-4 md:p-6">
      <PageHeader
        title="Qualidade do Pipo"
        description={`As avaliações de todas as lojas, com as respostas (guardadas por ${FEEDBACK_RETENTION_DAYS} dias), e quem mais usa o Pipo.`}
      />
      {!hydrated ? (
        <Skeleton className="h-96 w-full rounded-xl" />
      ) : !user?.superUser ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <ShieldAlert />
            </EmptyMedia>
            <EmptyTitle>Só para a equipe do React Menu</EmptyTitle>
            <EmptyDescription>Esta tela mostra respostas de todas as lojas: fica com os administradores da plataforma.</EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        // useSearchParams (the tab and the open rating) needs a Suspense boundary.
        <Suspense fallback={<Skeleton className="h-96 w-full rounded-xl" />}>
          <PipoAdmin />
        </Suspense>
      )}
    </div>
  );
}
