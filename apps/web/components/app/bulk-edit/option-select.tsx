"use client";

import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

/** A select over a fixed list of options. */
export function OptionSelect({
  options,
  value,
  onChange,
  label,
  invalid,
  disabled,
  className,
}: {
  options: { value: string; label: string }[];
  value: string;
  onChange: (value: string | null) => void;
  label: string;
  invalid?: boolean;
  disabled: boolean;
  className?: string;
}) {
  return (
    <Select items={options} value={value} onValueChange={onChange} disabled={disabled}>
      <SelectTrigger className={className} aria-label={label} aria-invalid={invalid}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {options.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
