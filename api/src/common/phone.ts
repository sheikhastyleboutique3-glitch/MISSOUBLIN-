/** Normalizes Algerian mobile numbers to +213XXXXXXXXX (mobile prefixes 5, 6, 7). Returns null if not a mobile number. */
export function normalizePhone(raw: string): string | null {
  const d = raw.replace(/[\s().-]/g, '');
  let m = /^(?:\+213|00213)([567]\d{8})$/.exec(d) ?? /^0([567]\d{8})$/.exec(d);
  return m ? `+213${m[1]}` : null;
}
