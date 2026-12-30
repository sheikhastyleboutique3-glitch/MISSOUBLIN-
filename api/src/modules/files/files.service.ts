import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { createHash, randomUUID } from 'crypto';
import { Db, DB } from '../../db/db';
import { Cipher } from '../../common/crypto';
import { AuditService } from '../audit/audit.service';
import { AuthzService } from '../identity/authz.service';
import { AuthUser } from '../identity/auth.service';
import { MerchantsService } from '../merchants/merchants.service';
import { LegalContractsService } from '../corporate/contracts.service';
import { HrAccess } from '../hr/hr-access';
import { FILE_STORE, FileStore } from './file-store';

export const PURPOSES = ['driver_document', 'merchant_document', 'product_image', 'contract_document', 'candidate_cv', 'employee_document', 'ticket_attachment'] as const;
export type Purpose = typeof PURPOSES[number];
export const MAX_FILE_BYTES = 5 * 1024 * 1024;
const IMAGES_ONLY: Purpose[] = ['product_image'];
/** Opening these files is recorded: they hold identity, contract or personal data. */
const SENSITIVE: Purpose[] = ['driver_document', 'merchant_document', 'contract_document', 'candidate_cv', 'employee_document', 'ticket_attachment'];

/** Recognises the file from its first bytes; what the browser claims is ignored. Anything else (HTML, SVG, scripts, office files) is refused. */
export function sniff(b: Buffer): string | null {
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length >= 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (b.length >= 12 && b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP') return 'image/webp';
  if (b.length >= 5 && b.subarray(0, 5).toString('latin1') === '%PDF-') return 'application/pdf';
  return null;
}
/** A display name only (the stored key is generated). Keeps letters in any script, digits and a few separators. */
export function cleanName(name: string | undefined, mime: string) {
  const ext = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'application/pdf': 'pdf' }[mime]!;
  const base = String(name ?? '').split(/[\\/]/).pop()!.replace(/\.[^.]*$/, '').replace(/[^\p{L}\p{N} ._-]/gu, '').trim().slice(0, 100) || 'file';
  return `${base}.${ext}`;
}

@Injectable()
export class FilesService {
  constructor(@Inject(DB) private readonly db: Db, @Inject('CIPHER') private readonly cipher: Cipher, @Inject(FILE_STORE) private readonly store: FileStore,
    private readonly authz: AuthzService, private readonly audit: AuditService, private readonly merchants: MerchantsService, private readonly contracts: LegalContractsService, private readonly hr: HrAccess) {}

  private has = async (u: AuthUser, perm: string) => this.authz.has(await this.authz.scopeFor(u.id, perm));
  private deny(): never { throw new ForbiddenException({ code: 'file_access_denied' }); }

  /** Who may see (mode 'read') or add and retire (mode 'write') files of one purpose on one record. The server decides; screens only hide buttons. */
  private async check(u: AuthUser, purpose: Purpose, entityId: string, mode: 'read' | 'write') {
    const exists = async (sql: string) => { if (!(await this.db.query(sql, [entityId, u.companyId])).rowCount) throw new NotFoundException({ code: 'file_target_not_found' }); };
    switch (purpose) {
      case 'driver_document':
        await exists('select 1 from drivers where user_id=$1 and company_id=$2');
        if (u.type === 'driver') { if (u.id !== entityId) this.deny(); return; }
        if (u.type !== 'staff' || !(await this.has(u, mode === 'write' ? 'drivers.decide' : 'drivers.read'))) this.deny(); return;
      case 'merchant_document': case 'product_image': {
        if (purpose === 'merchant_document') await exists('select 1 from merchants where id=$1 and company_id=$2');
        else await exists('select 1 from products p join merchants m on m.id=p.merchant_id where p.id=$1 and m.company_id=$2');
        if (u.type === 'merchant') {
          const c = await this.merchants.context(u, { write: mode === 'write', approved: false });
          const own = purpose === 'merchant_document' ? c.merchantId === entityId : !!(await this.db.query('select 1 from products where id=$1 and merchant_id=$2', [entityId, c.merchantId])).rowCount;
          if (!own) this.deny(); return;
        }
        if (purpose === 'product_image' && mode === 'read') return; // product pictures are public
        if (u.type !== 'staff' || !(await this.has(u, mode === 'write' ? 'merchants.decide' : 'merchants.read'))) this.deny(); return;
      }
      case 'contract_document':
        if (u.type !== 'staff') this.deny();
        await this.contracts.get(u, entityId); // read access, including the confidential-contract rule
        if (mode === 'write') await this.authz.assert(u.id, 'contracts.manage'); return;
      case 'candidate_cv':
        if (u.type !== 'staff') this.deny();
        await exists('select 1 from candidates where id=$1 and company_id=$2');
        await this.authz.assertAny(u.id, mode === 'write' ? 'hr.recruitment.manage' : 'hr.recruitment.read'); return;
      case 'ticket_attachment': {
        // The person who opened the ticket, and support staff. Nobody adds to a closed ticket.
        const tk = (await this.db.query('select requester_id, status from tickets where id=$1 and company_id=$2', [entityId, u.companyId])).rows[0];
        if (!tk) throw new NotFoundException({ code: 'file_target_not_found' });
        if (mode === 'write' && tk.status === 'closed') throw new ConflictException({ code: 'ticket_closed' });
        if (u.type !== 'staff') { if (tk.requester_id !== u.id) this.deny(); return; }
        if (!(await this.has(u, mode === 'write' ? 'support.work' : 'support.read'))) this.deny(); return;
      }
      case 'employee_document': {
        if (u.type !== 'staff') this.deny();
        const e = await this.hr.load(this.db, u.companyId, entityId);
        if (mode === 'read' && e.user_id === u.id) return; // employees see their own documents
        await this.hr.assert(this.db, u, mode === 'write' ? 'hr.employees.manage' : 'hr.employees.read', e); return;
      }
    }
  }
  private purposeOf(p: string): Purpose { if (!(PURPOSES as readonly string[]).includes(p)) throw new BadRequestException({ code: 'invalid_file_purpose' }); return p as Purpose; }

  async upload(u: AuthUser, q: { purpose: string; entityId: string; label?: string; name?: string }, body: unknown) {
    const purpose = this.purposeOf(q.purpose);
    if (!/^[0-9a-f-]{36}$/i.test(q.entityId ?? '')) throw new BadRequestException({ code: 'file_target_not_found' });
    if (!Buffer.isBuffer(body) || body.length === 0) throw new BadRequestException({ code: 'file_empty' });
    if (body.length > MAX_FILE_BYTES) throw new BadRequestException({ code: 'file_too_large' });
    const mime = sniff(body);
    if (!mime || (IMAGES_ONLY.includes(purpose) && mime === 'application/pdf')) throw new BadRequestException({ code: 'file_type_not_allowed' });
    const label = String(q.label ?? '').trim().slice(0, 120);
    if (label.length < 2) throw new BadRequestException({ code: 'file_label_required' });
    await this.check(u, purpose, q.entityId, 'write');
    const key = `${u.companyId.slice(0, 8)}/${randomUUID()}`;
    await this.store.put(key, this.cipher.encryptBytes(body)); // stored encrypted; written before the row so a row never points at nothing
    return this.db.tx(async t => {
      const f = (await t.query(`insert into files(company_id,purpose,entity_id,label,filename,mime,size_bytes,sha256,storage_key,uploaded_by) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
        returning id, purpose, entity_id, label, filename, mime, size_bytes, created_at`, [u.companyId, purpose, q.entityId, label, cleanName(q.name, mime), mime, body.length, createHash('sha256').update(body).digest('hex'), key, u.id])).rows[0];
      await this.audit.log(t, { companyId: u.companyId, actorId: u.id, action: 'file.uploaded', entityType: purpose, entityId: q.entityId, after: { fileId: f.id, label, mime, size: body.length } });
      return f;
    });
  }

  async list(u: AuthUser, purpose: string, entityId: string) {
    const p = this.purposeOf(purpose); await this.check(u, p, entityId, 'read');
    return (await this.db.query(`select id, purpose, entity_id, label, filename, mime, size_bytes, created_at, retired_at, retire_reason from files where company_id=$1 and purpose=$2 and entity_id=$3 order by created_at desc`, [u.companyId, p, entityId])).rows;
  }

  async content(u: AuthUser, id: string) {
    const f = (await this.db.query('select * from files where id=$1 and company_id=$2', [id, u.companyId])).rows[0];
    if (!f) throw new NotFoundException({ code: 'file_not_found' });
    await this.check(u, f.purpose, f.entity_id, 'read');
    if (SENSITIVE.includes(f.purpose)) await this.db.tx(t => this.audit.log(t, { companyId: u.companyId, actorId: u.id, action: 'file.viewed', entityType: f.purpose, entityId: f.entity_id, after: { fileId: id } }));
    return this.read(f);
  }

  /** Product pictures only, without sign-in, so the shop can show them in plain image tags. Retired pictures are gone. */
  async publicImage(id: string) {
    const f = (await this.db.query(`select * from files where id=$1 and purpose='product_image' and retired_at is null`, [id])).rows[0];
    if (!f) throw new NotFoundException({ code: 'file_not_found' });
    return this.read(f);
  }

  private async read(f: any) {
    const data = this.cipher.decryptBytes(await this.store.get(f.storage_key));
    if (createHash('sha256').update(data).digest('hex') !== f.sha256) throw new Error(`file ${f.id} does not match its checksum`);
    return { data, mime: f.mime as string, filename: f.filename as string };
  }

  async retire(u: AuthUser, id: string, reason: string) {
    if (!reason || reason.trim().length < 3) throw new BadRequestException({ code: 'reason_required' });
    const f = (await this.db.query('select * from files where id=$1 and company_id=$2', [id, u.companyId])).rows[0];
    if (!f) throw new NotFoundException({ code: 'file_not_found' });
    await this.check(u, f.purpose, f.entity_id, 'write');
    if (f.retired_at) throw new BadRequestException({ code: 'file_already_retired' });
    return this.db.tx(async t => {
      await t.query('update files set retired_at=now(), retired_by=$2, retire_reason=$3 where id=$1', [id, u.id, reason.trim()]);
      await this.audit.log(t, { companyId: u.companyId, actorId: u.id, action: 'file.retired', entityType: f.purpose, entityId: f.entity_id, reason: reason.trim(), after: { fileId: id } });
      return { id, retired: true };
    });
  }
}
