/** Rounds to the cent (money columns are `decimal(10,2)`). */
export const money = (value: number) => Math.round(value * 100) / 100

/** A database value (a decimal string, a sum that may be null) to the cent; null is 0. */
export const moneyOf = (value: unknown) => money(Number(value ?? 0))

/** "R$ 12,50", as the messages show it. */
export const brl = (value: number) =>
  value.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
