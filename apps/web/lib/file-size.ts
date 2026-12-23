const megabytes = new Intl.NumberFormat("pt-BR", { style: "unit", unit: "megabyte", maximumFractionDigits: 1 });
const kilobytes = new Intl.NumberFormat("pt-BR", { style: "unit", unit: "kilobyte", maximumFractionDigits: 0 });

/** A file's size as people read it: "1,5 MB", "320 kB" (never "0 kB"). */
export const fileSize = (bytes: number) =>
  bytes >= 1_000_000 ? megabytes.format(bytes / 1_000_000) : kilobytes.format(Math.max(1, Math.round(bytes / 1000)));
