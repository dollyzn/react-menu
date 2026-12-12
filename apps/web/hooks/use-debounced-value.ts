import { useEffect, useState } from "react";

/** `value` once it stopped changing for `delay` ms (a search box asks once per pause, not per letter). */
export function useDebouncedValue<T>(value: T, delay: number) {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), delay);
    return () => clearTimeout(timer);
  }, [value, delay]);
  return settled;
}
