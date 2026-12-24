/** Quantities have up to 3 decimals; arithmetic is done on integer thousandths to stay exact. */
export const toMilli = (v: string | number): number => Math.round(Number(v) * 1000);
export const fromMilli = (m: number): string => (m / 1000).toFixed(3);
