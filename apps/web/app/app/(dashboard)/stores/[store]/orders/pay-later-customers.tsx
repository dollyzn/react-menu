"use client";

import { AskPipo } from "@/components/app/assistant/ask-pipo";
import { useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import type { PayLaterCustomerSort } from "@react-menu/contracts";
import { SearchInput } from "@/components/app/search-input";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import useDebouncedEffect from "@/hooks/use-debounced-effect";
import { useLastValue } from "@/hooks/use-last-value";
import { cn } from "@/lib/utils";
import { useAppSelector } from "@/redux/hooks";
import { useGetPayLaterCustomersQuery } from "@/redux/features/order/orderApi";
import { PayLaterCustomerCard } from "./pay-later-customer-card";
import { ReceivePayment } from "./receive-payment";
import { ReceiveSeveral, type Receiving } from "./receive-several";

const PER_PAGE = 12;

const SORTS: { value: PayLaterCustomerSort; label: string }[] = [
  { value: "due:desc", label: "Maior valor" },
  { value: "since:asc", label: "Há mais tempo" },
  { value: "name:asc", label: "Nome (A–Z)" },
];

/**
 * "Pagar depois" by customer: each one with what they owe, since when and
 * their orders, to receive all of them, or the ones ticked, in one go.
 */
export function PayLaterCustomers({ storeId }: { storeId: string }) {
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<PayLaterCustomerSort>("due:desc");
  const [page, setPage] = useState(1);
  useDebouncedEffect(
    () => {
      setQuery(search.trim());
      setPage(1);
    },
    [search],
    300
  );
  const { data, isLoading, isFetching, isError, refetch } = useGetPayLaterCustomersQuery({
    storeId,
    search: query || undefined,
    sort,
    page,
    perPage: PER_PAGE,
  });
  const storeName = useAppSelector((state) => state.auth.user?.stores.find((store) => store.id === storeId)?.name);
  const [receiving, setReceiving] = useState<Receiving | null>(null);
  const shown = useLastValue(receiving);
  const customers = data?.data ?? [];
  const total = data?.meta.total ?? 0;
  const lastPage = Math.max(1, Math.ceil(total / PER_PAGE));
  // The last customer of a later page was received: back to the last page there is.
  if (data && !isFetching && customers.length === 0 && page > lastPage) setPage(lastPage);

  return (
    <section aria-label="Clientes com pedidos para pagar depois" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <SearchInput
          value={search}
          onValueChange={setSearch}
          placeholder="Cliente, telefone ou número"
          aria-label="Buscar cliente, telefone ou número do pedido"
          wrapperClassName="w-full min-w-0 sm:w-auto sm:max-w-xs sm:flex-1"
        />
        <Select
          items={SORTS}
          value={sort}
          onValueChange={(next) => {
            if (!next) return;
            setSort(next as PayLaterCustomerSort);
            setPage(1);
          }}
        >
          <SelectTrigger aria-label="Ordenar clientes" className="w-40">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {SORTS.map((option) => (
              <SelectItem key={option.value} value={option.value}>
                {option.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <p className="ml-auto text-sm text-muted-foreground tabular-nums" aria-live="polite">
          {isLoading ? "" : `${total} ${total === 1 ? "cliente" : "clientes"}`}
        </p>
        <AskPipo
          managers
          about="o Pagar depois"
          className="my-0"
          questions={[
            "Quem deve há mais tempo no Pagar depois?",
            "Quanto tenho a receber no total, e de quantos clientes?",
            "Quais clientes devem mais de R$ 100?",
          ]}
        />
      </div>

      {isError && !data ? (
        <div role="alert" className="flex flex-col items-center gap-3 rounded-2xl border border-dashed p-8 text-center">
          <p className="text-sm text-muted-foreground">Não foi possível carregar os clientes.</p>
          <Button variant="outline" size="sm" onClick={() => void refetch()}>
            Tentar de novo
          </Button>
        </div>
      ) : isLoading ? (
        <div className="grid gap-3 lg:grid-cols-2">
          {Array.from({ length: 4 }, (_, index) => (
            <Skeleton key={index} className="h-56 rounded-2xl" />
          ))}
        </div>
      ) : customers.length === 0 ? (
        <p className="rounded-2xl border border-dashed p-8 text-center text-sm text-muted-foreground">
          {query ? `Ninguém encontrado com “${query}”.` : "Ninguém devendo agora."}
        </p>
      ) : (
        <div className={cn("grid items-start gap-3 lg:grid-cols-2", isFetching && "opacity-70 transition-opacity")}>
          {customers.map((customer) => (
            <PayLaterCustomerCard
              // A new list of orders (one paid) starts with nothing ticked.
              key={`${customer.key}:${customer.orders.map((order) => order.id).join(",")}`}
              customer={customer}
              storeName={storeName}
              onReceive={(orders) => setReceiving({ customer, orders })}
            />
          ))}
        </div>
      )}

      {lastPage > 1 && (
        <nav aria-label="Páginas de clientes" className="flex items-center justify-end gap-2 text-sm">
          <span className="text-muted-foreground tabular-nums">
            {(page - 1) * PER_PAGE + 1}–{Math.min(page * PER_PAGE, total)} de {total}
          </span>
          <Button variant="outline" size="icon-sm" aria-label="Página anterior" disabled={page <= 1} onClick={() => setPage(page - 1)}>
            <ChevronLeft />
          </Button>
          <Button
            variant="outline"
            size="icon-sm"
            aria-label="Próxima página"
            disabled={page >= lastPage}
            onClick={() => setPage(page + 1)}
          >
            <ChevronRight />
          </Button>
        </nav>
      )}

      {shown && shown.orders.length === 1 && (
        <ReceivePayment
          order={shown.orders[0]}
          storeId={storeId}
          open={receiving !== null}
          onClose={() => setReceiving(null)}
        />
      )}
      {shown && shown.orders.length > 1 && (
        <ReceiveSeveral storeId={storeId} receiving={shown} open={receiving !== null} onClose={() => setReceiving(null)} />
      )}
    </section>
  );
}
