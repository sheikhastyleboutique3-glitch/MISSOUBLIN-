import { pageSql } from '../../common/paging';
import { ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { Db, DB } from '../../db/db';
import { Cipher } from '../../common/crypto';
import { AuditService } from '../audit/audit.service';
import { AuthzService } from '../identity/authz.service';
import { AuthUser } from '../identity/auth.service';

const mask = (v: string | null) => (v ? `••••${v.slice(-4)}` : null);

/** A supplier cannot receive orders until someone other than the person who registered it approves it. */
@Injectable()
export class SuppliersService {
  constructor(@Inject(DB) private readonly db: Db, @Inject('CIPHER') private readonly cipher: Cipher, private readonly authz: AuthzService, private readonly audit: AuditService) {}

  async create(u: AuthUser, d: { name: string; taxId?: string; registrationNo?: string; contactName?: string; phone?: string; email?: string; address?: string; bankAccount?: string }) {
    await this.authz.assert(u.id, 'procurement.supplier.manage');
    return this.db.tx(async q => {
      if (d.taxId && (await q.query('select 1 from suppliers where company_id=$1 and tax_id=$2', [u.companyId, d.taxId])).rowCount) throw new ConflictException({ code: 'supplier_exists' });
      const s = (await q.query(
        `insert into suppliers(company_id,name,tax_id,registration_no,contact_name,phone,email,address,bank_account_enc,created_by) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) returning id`,
        [u.companyId, d.name, d.taxId ?? null, d.registrationNo ?? null, d.contactName ?? null, d.phone ?? null, d.email ?? null, d.address ?? null, d.bankAccount ? this.cipher.encrypt(d.bankAccount) : null, u.id])).rows[0];
      await this.audit.log(q, { companyId: u.companyId, actorId: u.id, action: 'supplier.created', entityType: 'supplier', entityId: s.id, after: { name: d.name, hasBank: !!d.bankAccount } });
      return { id: s.id, status: 'pending' };
    });
  }

  async decide(u: AuthUser, id: string, decision: 'approved' | 'suspended' | 'rejected', reason?: string) {
    await this.authz.assert(u.id, 'procurement.supplier.approve');
    if (decision !== 'approved' && (!reason || reason.trim().length < 5)) throw new ConflictException({ code: 'reason_required' });
    return this.db.tx(async q => {
      const s = (await q.query('select * from suppliers where id=$1 and company_id=$2 for update', [id, u.companyId])).rows[0];
      if (!s) throw new NotFoundException({ code: 'supplier_not_found' });
      if (s.created_by === u.id) throw new ForbiddenException({ code: 'separation_of_duties' });
      const ok = (decision === 'approved' && ['pending', 'suspended'].includes(s.status)) || (decision === 'suspended' && s.status === 'approved') || (decision === 'rejected' && s.status === 'pending');
      if (!ok) throw new ConflictException({ code: 'supplier_status_invalid', status: s.status });
      await q.query('update suppliers set status=$2, status_reason=$3, decided_by=$4, decided_at=now() where id=$1', [id, decision, reason ?? null, u.id]);
      await this.audit.log(q, { companyId: u.companyId, actorId: u.id, action: `supplier.${decision}`, entityType: 'supplier', entityId: id, before: { status: s.status }, after: { status: decision }, reason });
      return { id, status: decision };
    });
  }

  async addDocument(u: AuthUser, id: string, d: { kind: string; reference?: string; expiresOn?: string }) {
    await this.authz.assert(u.id, 'procurement.supplier.manage');
    return this.db.tx(async q => {
      if (!(await q.query('select 1 from suppliers where id=$1 and company_id=$2', [id, u.companyId])).rowCount) throw new NotFoundException({ code: 'supplier_not_found' });
      const r = (await q.query('insert into supplier_documents(supplier_id,kind,reference,expires_on) values ($1,$2,$3,$4) returning id', [id, d.kind, d.reference ?? null, d.expiresOn ?? null])).rows[0];
      await this.audit.log(q, { companyId: u.companyId, actorId: u.id, action: 'supplier.document_added', entityType: 'supplier', entityId: id, after: { kind: d.kind, expiresOn: d.expiresOn } });
      return { id: r.id };
    });
  }

  async list(u: AuthUser, status?: string) {
    await this.authz.assertAny(u.id, 'procurement.read');
    return (await this.db.query(`select id, name, tax_id, status, created_at from suppliers where company_id=$1 and ($2::text is null or status=$2) order by name ${pageSql(500)}`, [u.companyId, status ?? null])).rows;
  }

  /** Bank details are shown in full only to people who may manage suppliers, and that view is audited. */
  async get(u: AuthUser, id: string) {
    await this.authz.assertAny(u.id, 'procurement.read');
    const s = (await this.db.query('select * from suppliers where id=$1 and company_id=$2', [id, u.companyId])).rows[0];
    if (!s) throw new NotFoundException({ code: 'supplier_not_found' });
    const full = this.authz.has(await this.authz.scopeFor(u.id, 'procurement.supplier.manage'));
    const bank = s.bank_account_enc ? this.cipher.decrypt(s.bank_account_enc) : null;
    if (full && bank) await this.db.tx(q => this.audit.log(q, { companyId: u.companyId, actorId: u.id, action: 'supplier.bank_viewed', entityType: 'supplier', entityId: id }));
    const { bank_account_enc, ...pub } = s; void bank_account_enc;
    const documents = (await this.db.query('select id, kind, reference, expires_on, created_at from supplier_documents where supplier_id=$1 order by created_at', [id])).rows;
    return { ...pub, bank_account: full ? bank : mask(bank), documents };
  }
}
