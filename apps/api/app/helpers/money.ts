/** Rounds to the cent (money columns are `decimal(10,2)`). */
export const money = (value: number) => Math.round(value * 100) / 100

/** "R$ 12,50", as the messages show it. */
export const brl = (value: number) =>
  value.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
