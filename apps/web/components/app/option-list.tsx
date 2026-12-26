"use client";

import { useState } from "react";
import { Autocomplete } from "@base-ui/react/autocomplete";
import { SearchIcon } from "lucide-react";
import { InputGroup, InputGroupAddon } from "@/components/ui/input-group";
import { keepFirst, searchOptions, type ListOptionGroup } from "@/lib/option-search";
import { cn } from "@/lib/utils";

const HEADING = "px-2 py-1.5 text-xs font-medium text-muted-foreground";

/**
 * A list to pick from inside a popover (the tables' filters, columns,
 * density and sort, Pipo's models), on Base UI's `Autocomplete`, always
 * open: the first option starts highlighted, and the arrows and Enter move
 * and pick. With `searchPlaceholder` it has a search field (`searchOptions`).
 * The options go as data (`items`), so the highlight stays on its option
 * when others arrive.
 */
export function OptionList({
  label,
  heading,
  searchPlaceholder,
  groups,
  separated = false,
  empty,
  className,
  children,
}: {
  /** Names the list. */
  label: string;
  heading?: React.ReactNode;
  searchPlaceholder?: string;
  groups: ListOptionGroup[];
  /** A line between the groups (while nothing is typed). */
  separated?: boolean;
  /** When nothing matches. */
  empty?: React.ReactNode;
  /** The scrolling list's. */
  className?: string;
  /** Under the list ("Limpar"). */
  children?: React.ReactNode;
}) {
  const [search, setSearch] = useState("");
  const found = searchOptions(groups, search);
  // Base UI follows an option the user moved to, but the first one, highlighted by itself, only by
  // its place: until something else is typed it stays first, and what arrives later comes after it.
  const [first, setFirst] = useState<{ search: string; id: string } | null>(null);
  const shown = first?.search === search ? keepFirst(found, first.id) : found;
  const top = shown.find((group) => group.options.length > 0)?.options[0].id;
  if (top !== undefined && (first?.search !== search || first.id !== top)) setFirst({ search, id: top });
  const options = new Map(shown.flatMap((group) => group.options.map((option) => [option.id, option] as const)));
  const lines = separated && !search.trim();
  // Base UI leaves out a group without options: what it has to say goes under the list.
  const notes = shown.filter((group) => group.options.length === 0);
  return (
    <Autocomplete.Root
      inline
      open
      items={shown.map((group) => ({ group, items: group.options.map((option) => option.id) }))}
      filter={null}
      autoHighlight="always"
      keepHighlight
      value={search}
      onValueChange={(next, { reason }) => {
        // Picking an option would write it in the field.
        if (reason !== "item-press") setSearch(next);
      }}
    >
      <div className="flex size-full flex-col overflow-hidden rounded-xl bg-popover p-1 text-popover-foreground">
        {heading}
        {searchPlaceholder ? (
          <div className="p-1 pb-0">
            <InputGroup className="h-8! rounded-lg! border-input/30 bg-input/30 shadow-none! *:data-[slot=input-group-addon]:pl-2!">
              <Autocomplete.Input
                placeholder={searchPlaceholder}
                aria-label={searchPlaceholder}
                className="w-full text-sm outline-hidden"
                onKeyDown={(event) => {
                  // On an empty field Base UI picks the highlighted option with Space; here it only types.
                  if (event.key === " ") event.preventBaseUIHandler();
                }}
              />
              <InputGroupAddon>
                <SearchIcon className="size-4 shrink-0 opacity-50" />
              </InputGroupAddon>
            </InputGroup>
          </div>
        ) : (
          // Takes the focus unseen, so the keyboard works on a list without a search (and none opens on phones).
          <Autocomplete.Input aria-label={label} readOnly inputMode="none" className="sr-only" />
        )}
        {empty && (
          <Autocomplete.Empty>
            {notes.length === 0 && <p className="py-6 text-center text-sm">{empty}</p>}
          </Autocomplete.Empty>
        )}
        <Autocomplete.List
          aria-label={label}
          className={cn("no-scrollbar max-h-72 scroll-py-1 overflow-x-hidden overflow-y-auto outline-none", className)}
        >
          {({ group, items }: { group: ListOptionGroup; items: string[] }) => (
            <Autocomplete.Group
              key={group.id}
              items={items}
              className={cn("overflow-hidden p-1", lines && "not-last:border-b")}
            >
              {group.heading && (
                <Autocomplete.GroupLabel className={HEADING}>
                  {group.heading}
                </Autocomplete.GroupLabel>
              )}
              <Autocomplete.Collection>
                {(id: string) => {
                  const option = options.get(id);
                  return (
                    option && (
                      <Autocomplete.Item
                        key={id}
                        value={id}
                        aria-selected={option.selected}
                        onClick={option.onSelect}
                        className={cn(
                          "relative flex cursor-pointer items-center gap-2 rounded-sm px-2 py-1.5 text-sm outline-hidden transition-colors select-none data-highlighted:bg-muted data-highlighted:text-foreground [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4 data-highlighted:*:[svg]:text-foreground",
                          option.className
                        )}
                      >
                        {option.content}
                      </Autocomplete.Item>
                    )
                  );
                }}
              </Autocomplete.Collection>
              {group.note}
            </Autocomplete.Group>
          )}
        </Autocomplete.List>
        {notes.map((group) => (
          <div key={group.id} className="p-1">
            {group.heading && <p className={HEADING}>{group.heading}</p>}
            {group.note}
          </div>
        ))}
        {children}
      </div>
    </Autocomplete.Root>
  );
}
