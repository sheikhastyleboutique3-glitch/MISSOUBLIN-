/** DZD amounts are handled as integer centimes in code to avoid floating point errors. */
export const toCents = (v: string | number): number => Math.round(Number(v) * 100);
export const fromCents = (c: number): string => (c / 100).toFixed(2);
