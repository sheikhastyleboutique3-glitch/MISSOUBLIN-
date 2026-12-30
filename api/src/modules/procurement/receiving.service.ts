import { pageSql } from '../../common/paging';
import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { Db, DB } from '../../db/db';
import { fromMilli, toMilli } from '../../common/qty';
import { FinanceOutboxService } from '../accounting/finance-outbox.service';
import { AuditService } from '../audit/audit.service';
import { AuthzService } from '../identity/authz.service';
import { AuthUser } from '../identity/auth.service';
import { StockEngine } from '../inventory/stock.engine';

export interface ReceiptLineIn { poLineId: string; qtyAccepted: number; qtyRejected?: number; batchNo?: string; expiresOn?: string; locationId?: string }

/**
 * Goods receipt: what physically arrived. Accepted stock goes into inventory at the ORDER price (through the stock engine);
 * expense lines do not touch stock. Accepted + rejected can never exceed what is still open on the order.
 */
@Injectable()
export class ReceivingService {
  constructor(@Inject(DB) private readonly db: Db, private readonly authz: AuthzService, private readonly audit: AuditService, private readonly stock: StockEngine,
    private readonly outbox: FinanceOutboxService) {}

  async receive(u: AuthUser, d: { poId: string; warehouseId: string; note?: string; lines: ReceiptLineIn[] }) {
    await this.authz.assert(u.id, 'procurement.receive');
    if (!d.lines?.length) throw new BadRequestException({ code: 'lines_required' });
    if (new Set(d.lines.map(l => l.poLineId)).size !== d.lines.length) throw new BadRequestException({ code: 'duplicate_lines' });
    return this.db.tx(async q => {
      const po = (await q.query('select * from purchase_orders where id=$1 and company_id=$2 for update', [d.poId, u.companyId])).rows[0];
      if (!po) throw new NotFoundException({ code: 'po_not_found' });
      if (!['issued', 'partially_received'].includes(po.status)) throw new ConflictException({ code: 'po_not_receivable' });
      if (po.created_by === u.id) throw new ForbiddenException({ code: 'separation_of_duties' }); // the buyer does not also confirm the delivery
      await this.stock.warehouse(q, u.companyId, d.warehouseId);
      const no = `GRN-${String((await q.query(`select nextval('grn_no_seq') as n`)).rows[0].n).padStart(6, '0')}`;
      const grn = (await q.query('insert into goods_receipts(company_id,grn_no,po_id,warehouse_id,received_by,note) values ($1,$2,$3,$4,$5,$6) returning id', [u.companyId, no, d.poId, d.warehouseId, u.id, d.note ?? null])).rows[0];
      let accepted = 0;
      for (const l of d.lines) {
        const pl = (await q.query('select * from purchase_order_lines where id=$1 and po_id=$2 for update', [l.poLineId, d.poId])).rows[0];
        if (!pl) throw new BadRequestException({ code: 'po_line_not_found' });
        const acc = toMilli(l.qtyAccepted), rej = toMilli(l.qtyRejected ?? 0);
        if (acc < 0 || rej < 0 || acc + rej <= 0) throw new BadRequestException({ code: 'invalid_quantity' });
        const open = toMilli(pl.qty) - toMilli(pl.received_qty) - toMilli(pl.rejected_qty);
        if (acc + rej > open) throw new ConflictException({ code: 'receipt_exceeds_order', open: fromMilli(open) });
        await q.query('insert into goods_receipt_lines(grn_id,po_line_id,qty_accepted,qty_rejected,unit_cost,batch_no,expires_on) values ($1,$2,$3,$4,$5,$6,$7)',
          [grn.id, pl.id, fromMilli(acc), fromMilli(rej), pl.unit_price, l.batchNo ?? null, l.expiresOn ?? null]);
        if (acc > 0 && pl.item_id) {
          await this.stock.receive(q, { companyId: u.companyId, userId: u.id, to: { warehouseId: d.warehouseId, locationId: l.locationId }, itemId: pl.item_id, qtyMilli: acc, unitCost: pl.unit_price,
            batchNo: l.batchNo, expiresOn: l.expiresOn, kind: 'receipt', reason: `Goods receipt ${no} for ${po.po_no}`, refType: 'goods_receipt', refId: grn.id });
        }
        if (acc > 0) accepted++;
        await q.query('update purchase_order_lines set received_qty = received_qty + $2, rejected_qty = rejected_qty + $3 where id=$1', [pl.id, fromMilli(acc), fromMilli(rej)]);
      }
      const open = (await q.query('select count(*)::int as n from purchase_order_lines where po_id=$1 and received_qty + rejected_qty < qty', [d.poId])).rows[0].n;
      const status = open === 0 ? 'received' : 'partially_received';
      await q.query('update purchase_orders set status=$2 where id=$1', [d.poId, status]);
      // Accounting is queued, not posted here: the accountant posts it, and a missing mapping blocks only that event.
      if (accepted > 0) await this.outbox.enqueue(q, u.companyId, 'goods_receipt', grn.id, { at: new Date().toISOString(), grnNo: no });
      await this.audit.log(q, { companyId: u.companyId, actorId: u.id, action: 'goods_receipt.created', entityType: 'goods_receipt', entityId: grn.id, after: { grnNo: no, poNo: po.po_no, status } });
      return { id: grn.id, grnNo: no, poStatus: status };
    });
  }

  async list(u: AuthUser, poId?: string) {
    await this.authz.assert(u.id, 'procurement.read');
    return (await this.db.query(`select g.id, g.grn_no, g.po_id, g.warehouse_id, g.received_by, g.created_at,
        (select coalesce(sum(qty_accepted),0)::text from goods_receipt_lines where grn_id=g.id) as accepted, (select coalesce(sum(qty_rejected),0)::text from goods_receipt_lines where grn_id=g.id) as rejected
        from goods_receipts g where g.company_id=$1 and ($2::uuid is null or g.po_id=$2) order by g.created_at desc ${pageSql(300)}`, [u.companyId, poId ?? null])).rows;
  }
}
