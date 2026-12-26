"use client"

import * as React from "react"
import { Autocomplete } from "@base-ui/react/autocomplete"

import { cn } from "@/lib/utils"
import { InputGroup, InputGroupAddon } from "@/components/ui/input-group"
import { CheckIcon, SearchIcon } from "lucide-react"

/**
 * Local: shadcn's Command on Base UI's Autocomplete, always open inside a
 * popover, instead of cmdk (which brought Radix's Dialog along). Items hide
 * themselves when the search doesn't match their `value`: every word typed,
 * in any order, accents and case aside.
 */
const CommandSearch = React.createContext("")

const plain = (text: string) =>
  text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()

const matches = (value: string, search: string) => {
  const text = plain(value)
  return plain(search)
    .split(/\s+/)
    .every((word) => text.includes(word))
}

/** Without a `CommandInput`, put a `CommandKeys`: the arrows and Enter go through the field. */
function Command({ className, children, ...props }: React.ComponentProps<"div">) {
  const [search, setSearch] = React.useState("")
  return (
    <Autocomplete.Root
      inline
      open
      mode="none"
      autoHighlight="always"
      keepHighlight
      value={search}
      onValueChange={(next, { reason }) => {
        // Picking an item would write it in the field.
        if (reason !== "item-press") setSearch(next)
      }}
    >
      <CommandSearch value={search}>
        <div
          data-slot="command"
          className={cn(
            "group/command flex size-full flex-col overflow-hidden rounded-xl! bg-popover p-1 text-popover-foreground",
            className
          )}
          {...props}
        >
          {children}
        </div>
      </CommandSearch>
    </Autocomplete.Root>
  )
}

function CommandInput({ className, ...props }: Autocomplete.Input.Props) {
  return (
    <div data-slot="command-input-wrapper" className="p-1 pb-0">
      <InputGroup className="h-8! rounded-lg! border-input/30 bg-input/30 shadow-none! *:data-[slot=input-group-addon]:pl-2!">
        <Autocomplete.Input
          data-slot="command-input"
          aria-label={props.placeholder}
          className={cn(
            "w-full text-sm outline-hidden disabled:cursor-not-allowed disabled:opacity-50",
            className
          )}
          {...props}
        />
        <InputGroupAddon>
          <SearchIcon className="size-4 shrink-0 opacity-50" />
        </InputGroupAddon>
      </InputGroup>
    </div>
  )
}

/** For a short list with no search: takes the focus unseen, so the arrows and Enter move and pick (no keyboard on phones). */
function CommandKeys({ label }: { label: string }) {
  return <Autocomplete.Input data-slot="command-keys" aria-label={label} readOnly inputMode="none" className="sr-only" />
}

function CommandList({ className, ...props }: Autocomplete.List.Props) {
  return (
    <Autocomplete.List
      data-slot="command-list"
      className={cn(
        "no-scrollbar max-h-72 scroll-py-1 overflow-x-hidden overflow-y-auto outline-none",
        className
      )}
      {...props}
    />
  )
}

/** Shown while no item matches. */
function CommandEmpty({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="command-empty"
      className={cn(
        "py-6 text-center text-sm group-has-data-[slot=command-item]/command:hidden",
        className
      )}
      {...props}
    />
  )
}

/** Hides with its heading when none of its items match; what isn't an item (a spinner, an error) keeps it. */
function CommandGroup({
  className,
  heading,
  children,
  ...props
}: Autocomplete.Group.Props & { heading?: React.ReactNode }) {
  return (
    <Autocomplete.Group
      data-slot="command-group"
      className={cn("overflow-hidden p-1 text-foreground", className)}
      {...props}
    >
      {heading && (
        <Autocomplete.GroupLabel className="px-2 py-1.5 text-xs font-medium text-muted-foreground only:hidden">
          {heading}
        </Autocomplete.GroupLabel>
      )}
      {children}
    </Autocomplete.Group>
  )
}

/** Only between groups: gone while searching. */
function CommandSeparator({ className, ...props }: Autocomplete.Separator.Props) {
  if (React.useContext(CommandSearch).trim()) return null
  return (
    <Autocomplete.Separator
      data-slot="command-separator"
      className={cn("-mx-1 h-px bg-border", className)}
      {...props}
    />
  )
}

function CommandItem({
  className,
  children,
  value,
  onSelect,
  ...props
}: Omit<Autocomplete.Item.Props, "value" | "onSelect" | "onClick"> & {
  /** What the search looks in. */
  value: string
  onSelect: () => void
}) {
  if (!matches(value, React.useContext(CommandSearch))) return null
  return (
    <Autocomplete.Item
      data-slot="command-item"
      value={value}
      onClick={onSelect}
      className={cn(
        "group/command-item relative flex cursor-default items-center gap-2 rounded-sm px-2 py-1.5 text-sm outline-hidden select-none data-disabled:pointer-events-none data-disabled:opacity-50 data-highlighted:bg-muted data-highlighted:text-foreground [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4 data-highlighted:*:[svg]:text-foreground",
        className
      )}
      {...props}
    >
      {children}
      <CheckIcon className="ml-auto opacity-0 group-data-[checked=true]/command-item:opacity-100" />
    </Autocomplete.Item>
  )
}

export {
  Command,
  CommandInput,
  CommandKeys,
  CommandList,
  CommandEmpty,
  CommandGroup,
  CommandItem,
  CommandSeparator,
}
