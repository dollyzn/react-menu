"use client";

import { useEffect, useId, useState } from "react";
import { formatDistanceToNow, parseISO } from "date-fns";
import { ptBR } from "date-fns/locale";
import { User, UserCheck, X } from "lucide-react";
import type { CustomerSuggestion } from "@react-menu/contracts";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useFieldDraft } from "@/hooks/use-field-draft";
import { isEnter } from "@/lib/enter-key";
import { useSearchCustomersQuery } from "@/redux/features/order/orderApi";
import { formatPhoneBR } from "@/utils/string";
import { cn } from "@/lib/utils";

const nationalPhone = (phone: string) => formatPhoneBR(phone.replace(/^55/, ""));

/** Enough to search: 2+ letters or 3+ digits (part of a phone). */
const searchable = (term: string) => term.trim().length >= 2 || term.replace(/\D/g, "").length >= 3;

/**
 * Customer name with suggestions from the store's customers (by name or part
 * of the phone). Picking one fills the name and the phone; editing the name
 * afterwards unpicks it (the parent clears the phone it filled), and the ✕
 * clears both. Keyboard: ↑/↓ move, Enter picks, Esc closes. Used by the POS
 * ticket and the "Pagar depois" dialog. Typing renders only the field
 * (`useFieldDraft`): the POS page holds the name, and rendering it at every
 * key made typing lag on phones.
 */
export function CustomerAutocomplete({
  storeId,
  name,
  onPick,
  onUnpick,
  onNameChange,
  onClear,
  id,
  label = "Nome do cliente",
  placeholder = "Cliente (Balcão)",
  inputClassName = "h-9",
  invalid,
  disabled,
  inline = false,
  onEnter,
  resetKey,
}: {
  storeId: string;
  name: string;
  onNameChange: (name: string) => void;
  onPick: (customer: { name: string; phone: string }) => void;
  /** The picked customer was edited away: drop what was filled for them. */
  onUnpick: (customer: { name: string; phone: string }) => void;
  /** ✕: empty name and phone. */
  onClear: () => void;
  id?: string;
  /** The field's accessible name (a visible `<label htmlFor={id}>` may name it instead). */
  label?: string;
  placeholder?: string;
  inputClassName?: string;
  invalid?: boolean;
  disabled?: boolean;
  /**
   * The suggestions below the field in the flow, not over the content: in a
   * dialog, where an overlay would be clipped by its scrolling body.
   */
  inline?: boolean;
  /** Enter with no suggestion open (the next field; outside a form, Enter does nothing). */
  onEnter?: () => void;
  /** Changed by the owner when it resets the customer (a new ticket): a draft being typed goes. */
  resetKey?: number;
}) {
  const field = useFieldDraft(name, onNameChange, resetKey);
  const text = field.value;
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [term, setTerm] = useState("");
  const [picked, setPicked] = useState<{ name: string; phone: string } | null>(null);
  const isPicked = picked !== null && picked.name === text;

  // Debounced search term (no request per keystroke).
  useEffect(() => {
    const timer = setTimeout(() => setTerm(text), 250);
    return () => clearTimeout(timer);
  }, [text]);

  // `data`, not `currentData`: keep the last results while the next term
  // loads, so the list doesn't vanish (and ignore Enter) on every keystroke.
  const { data: suggestions = [], isFetching } = useSearchCustomersQuery(
    { storeId, search: term },
    { skip: !searchable(term) || isPicked }
  );
  const visible = open && !disabled && searchable(text) && !isPicked && suggestions.length > 0;

  const pick = (customer: CustomerSuggestion) => {
    const chosen = { name: customer.name, phone: nationalPhone(customer.phone) };
    onPick(chosen);
    field.replace(chosen.name);
    setPicked(chosen);
    setOpen(false);
  };

  const changeName = (value: string) => {
    field.change(value);
    if (picked && value !== picked.name) {
      onUnpick(picked);
      setPicked(null);
    }
    setOpen(true);
    setActive(0);
  };

  const clear = () => {
    setPicked(null);
    field.replace("");
    onClear();
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (!visible) {
      if (onEnter && isEnter(event)) {
        event.preventDefault();
        onEnter();
      }
      return;
    }
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActive((index) => (index + 1) % suggestions.length);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActive((index) => (index - 1 + suggestions.length) % suggestions.length);
    } else if (event.key === "Enter") {
      event.preventDefault();
      pick(suggestions[Math.min(active, suggestions.length - 1)]);
    } else if (event.key === "Escape") {
      setOpen(false);
    }
  };

  return (
    <>
      <div className="relative">
        {isPicked ? (
          <UserCheck className="pointer-events-none absolute inset-y-0 left-2.5 my-auto size-4 text-success" />
        ) : (
          <User className="pointer-events-none absolute inset-y-0 left-2.5 my-auto size-4 text-muted-foreground" />
        )}
        <Input
          id={id}
          value={text}
          disabled={disabled}
          onChange={(event) => changeName(event.target.value)}
          onFocus={() => {
            field.focus();
            setOpen(true);
          }}
          onBlur={() => {
            field.blur();
            setOpen(false);
          }}
          onKeyDown={onKeyDown}
          enterKeyHint={onEnter ? "next" : undefined}
          placeholder={placeholder}
          aria-label={id ? undefined : label}
          aria-invalid={invalid || undefined}
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={visible}
          aria-controls={listId}
          aria-activedescendant={visible ? `${listId}-${active}` : undefined}
          autoComplete="off"
          className={cn(inputClassName, "pl-8", text && "pr-8")}
        />
        {text && !disabled && (
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            aria-label="Limpar cliente"
            className="absolute inset-y-0 right-1 my-auto rounded-full text-muted-foreground"
            onClick={clear}
          >
            <X />
          </Button>
        )}
      </div>

      {visible && (
        <ul
          id={listId}
          role="listbox"
          aria-label="Clientes encontrados"
          aria-busy={isFetching}
          className={cn(
            "max-h-72 overflow-y-auto rounded-xl border bg-popover p-1 text-popover-foreground shadow-lg",
            inline ? "mt-1 max-h-56" : "absolute inset-x-4 top-full z-20 mt-1"
          )}
        >
          {suggestions.map((customer, index) => (
            <li
              key={customer.id}
              id={`${listId}-${index}`}
              role="option"
              aria-selected={index === active}
              // mousedown, not click: keeps the input focused (no blur first).
              onMouseDown={(event) => {
                event.preventDefault();
                pick(customer);
              }}
              onMouseEnter={() => setActive(index)}
              className={cn(
                "flex cursor-pointer items-center gap-3 rounded-lg px-2.5 py-2 text-sm",
                index === active && "bg-muted"
              )}
            >
              <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-primary/10 text-xs font-semibold text-primary">
                {customer.name.slice(0, 2).toUpperCase()}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium">{customer.name}</span>
                <span className="block text-xs text-muted-foreground tabular-nums">{nationalPhone(customer.phone)}</span>
              </span>
              <span className="shrink-0 text-right text-xs text-muted-foreground">
                <span className="block tabular-nums">
                  {customer.ordersCount} {customer.ordersCount === 1 ? "pedido" : "pedidos"}
                </span>
                {customer.lastOrderAt && (
                  <span className="block">
                    {formatDistanceToNow(parseISO(customer.lastOrderAt), { addSuffix: true, locale: ptBR })}
                  </span>
                )}
              </span>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
