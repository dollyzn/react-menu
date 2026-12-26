const count = new Intl.NumberFormat("pt-BR");

/** "1.234" */
export const formatCount = (value: number) => count.format(value);
/** "1 pedido", "1.234 pedidos" */
export const plural = (value: number, one: string, many: string) => `${count.format(value)} ${value === 1 ? one : many}`;
