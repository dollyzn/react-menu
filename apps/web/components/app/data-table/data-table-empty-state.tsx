import { Inbox, Search } from "lucide-react";
import { Button } from "@/components/ui/button";

/**
 * No rows. Filtered: says so and offers to clear the search and filters;
 * otherwise, nothing was added yet.
 */
export function EmptyState({ filtered, onClear }: { filtered: boolean; onClear: () => void }) {
  return (
    <div className="mx-auto flex max-w-sm flex-col items-center gap-1.5 whitespace-normal">
      <div className="mb-1.5 flex size-11 items-center justify-center rounded-xl bg-muted text-muted-foreground">
        {filtered ? <Search className="size-5" /> : <Inbox className="size-5" />}
      </div>
      <p className="font-semibold">{filtered ? "Nenhum resultado para essa busca" : "Nenhum registro encontrado"}</p>
      <p className="text-sm text-muted-foreground">
        {filtered ? "Tente outra busca ou tire algum filtro." : "Ainda não há nada cadastrado aqui."}
      </p>
      {filtered && (
        <Button variant="outline" size="sm" className="mt-2" onClick={onClear}>
          Limpar busca e filtros
        </Button>
      )}
    </div>
  );
}
