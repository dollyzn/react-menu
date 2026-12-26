/** Up to two initials of a customer's name, leaving out what is in parentheses; "?" without one. */
export function initialsOf(name: string | null) {
  const words = (name ?? "")
    .replace(/\(.*?\)/g, " ")
    .replace(/[^\p{L}\s]/gu, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (!words.length) return "?";
  return (words[0][0] + (words.length > 1 ? words.at(-1)![0] : "")).toUpperCase();
}
