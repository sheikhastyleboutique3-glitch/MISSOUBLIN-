import { toCents } from '../../common/money';
import { toMilli } from '../../common/qty';
/** Value of a line in centimes: quantity (3 decimals) x unit price, rounded once. Receipts and invoices must use this same rule or GRNI never clears exactly. */
export const lineCents = (qty: string | number, unitPrice: string | number) => Math.round((toMilli(qty) * toCents(unitPrice)) / 1000);
/** Invoice numbers are compared ignoring case, spaces and punctuation, so "INV-001" and "inv 001" count as the same. */
export const normalizeInvoiceNo = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

/** Used by the finance outbox: value of one receipt (accepted quantity x order price) per line, with its destination. */
export async function receiptValues(q: { query: (t: string, p?: unknown[]) => Promise<{ rows: any[] }> }, grnId: string) {
  const rows = (await q.query(`select l.qty_accepted, l.unit_cost, pl.item_id, pl.expense_account_id from goods_receipt_lines l join purchase_order_lines pl on pl.id=l.po_line_id where l.grn_id=$1 and l.qty_accepted > 0`, [grnId])).rows;
  return rows.map((r: any) => ({ itemId: r.item_id as string | null, expenseAccountId: r.expense_account_id as string | null, cents: lineCents(r.qty_accepted, r.unit_cost) }));
}
