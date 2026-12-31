import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { Db, DB, Queryable } from '../../db/db';
import { AuditService } from '../audit/audit.service';
import { AuthzService } from '../identity/authz.service';
import { AuthUser } from '../identity/auth.service';

/**
 * Standard contract clauses. Contract managers write them (contracts.manage); a contract approver who did not write the wording approves
 * it (contracts.approve). Only approved wording can be put into a contract, only while that contract is a draft, and the contract keeps
 * its own copy of the text. No clause text is supplied by the system: the company's lawyer writes them.
 */
@Injectable()
export class ClausesService {
  constructor(@Inject(DB) private readonly db: Db, private readonly authz: AuthzService, private readonly audit: AuditService) {}

  /** A confidential contract is "not found" for people who may not read it, as everywhere else. */
  private async contract(q: Queryable, u: AuthUser, id: string, lock: boolean) {
    const k = (await q.query(`select status, confidential, owner_id, created_by from legal_contracts where id=$1 and company_id=$2 ${lock ? 'for update' : ''}`, [id, u.companyId])).rows[0];
    if (!k || (k.confidential && k.owner_id !== u.id && k.created_by !== u.id && !this.authz.has(await this.authz.scopeFor(u.id, 'contracts.confidential.read', q)))) throw new NotFoundException({ code: 'contract_not_found' });
    return k;
  }

  private async clause(q: Queryable, u: AuthUser, id: string) {
    const c = (await q.query('select * from contract_clauses where id=$1 and company_id=$2', [id, u.companyId])).rows[0];
    if (!c) throw new NotFoundException({ code: 'clause_not_found' });
    return c;
  }

  async create(u: AuthUser, d: { code: string; title: string; category: string; language: string; body: string }) {
    await this.authz.assert(u.id, 'contracts.manage');
    return this.db.tx(async q => {
      if ((await q.query('select 1 from contract_clauses where company_id=$1 and code=$2 and language=$3', [u.companyId, d.code, d.language])).rowCount) throw new ConflictException({ code: 'clause_exists' });
      const c = (await q.query('insert into contract_clauses(company_id,code,title,category,language,created_by) values ($1,$2,$3,$4,$5,$6) returning id', [u.companyId, d.code, d.title, d.category, d.language, u.id])).rows[0];
      await q.query('insert into contract_clause_versions(clause_id,version_no,body,created_by) values ($1,1,$2,$3)', [c.id, d.body, u.id]);
      await this.audit.log(q, { companyId: u.companyId, actorId: u.id, action: 'clause.created', entityType: 'contract_clause', entityId: c.id, after: { code: d.code, language: d.language } });
      return { id: c.id, version: 1, status: 'draft' };
    });
  }

  /** Writes the draft wording: a new version when the latest one is approved, or edits the existing draft. */
  async draft(u: AuthUser, id: string, body: string) {
    await this.authz.assert(u.id, 'contracts.manage');
    return this.db.tx(async q => {
      await this.clause(q, u, id);
      const d = (await q.query(`select * from contract_clause_versions where clause_id=$1 and status='draft' for update`, [id])).rows[0];
      if (d) { await q.query('update contract_clause_versions set body=$2, created_by=$3 where id=$1', [d.id, body, u.id]); return { id, version: d.version_no, status: 'draft' }; }
      const n = (await q.query('select coalesce(max(version_no),0)+1 as n from contract_clause_versions where clause_id=$1', [id])).rows[0].n;
      await q.query('insert into contract_clause_versions(clause_id,version_no,body,created_by) values ($1,$2,$3,$4)', [id, n, body, u.id]);
      return { id, version: n, status: 'draft' };
    });
  }

  async approve(u: AuthUser, id: string) {
    await this.authz.assert(u.id, 'contracts.approve');
    return this.db.tx(async q => {
      const c = await this.clause(q, u, id);
      const d = (await q.query(`select * from contract_clause_versions where clause_id=$1 and status='draft' for update`, [id])).rows[0];
      if (!d) throw new ConflictException({ code: 'no_draft_version' });
      if (d.created_by === u.id) throw new ForbiddenException({ code: 'separation_of_duties' });
      await q.query(`update contract_clause_versions set status='superseded' where clause_id=$1 and status='approved'`, [id]);
      await q.query(`update contract_clause_versions set status='approved', approved_by=$2, approved_at=now() where id=$1`, [d.id, u.id]);
      await this.audit.log(q, { companyId: u.companyId, actorId: u.id, action: 'clause.approved', entityType: 'contract_clause', entityId: id, after: { code: c.code, version: d.version_no } });
      return { id, version: d.version_no, status: 'approved' };
    });
  }

  async setActive(u: AuthUser, id: string, active: boolean) {
    await this.authz.assert(u.id, 'contracts.manage');
    await this.clause(this.db, u, id);
    await this.db.query('update contract_clauses set active=$2 where id=$1', [id, active]);
    return { id, active };
  }

  async list(u: AuthUser, f: { language?: string; approvedOnly?: boolean }) {
    await this.authz.assertAny(u.id, 'contracts.read');
    return (await this.db.query(`select c.id, c.code, c.title, c.category, c.language, c.active,
        a.version_no as approved_version, a.body as approved_body, (select version_no from contract_clause_versions v where v.clause_id=c.id and v.status='draft') as draft_version
      from contract_clauses c left join contract_clause_versions a on a.clause_id=c.id and a.status='approved'
      where c.company_id=$1 and ($2::text is null or c.language=$2) and (not $3::boolean or (a.id is not null and c.active)) order by c.category, c.code`, [u.companyId, f.language ?? null, !!f.approvedOnly])).rows;
  }

  async get(u: AuthUser, id: string) {
    await this.authz.assertAny(u.id, 'contracts.read');
    const c = await this.clause(this.db, u, id);
    c.versions = (await this.db.query('select version_no, body, status, created_by, approved_by, approved_at, created_at from contract_clause_versions where clause_id=$1 order by version_no', [id])).rows;
    return c;
  }

  /** Puts the approved wording into a draft contract, as a copy, at the end (or at the given position). */
  async addToContract(u: AuthUser, contractId: string, clauseId: string) {
    await this.authz.assert(u.id, 'contracts.manage');
    return this.db.tx(async q => {
      const k = await this.contract(q, u, contractId, true);
      if (k.status !== 'draft') throw new ConflictException({ code: 'contract_not_draft' });
      const c = await this.clause(q, u, clauseId);
      if (!c.active) throw new BadRequestException({ code: 'clause_inactive' });
      const v = (await q.query(`select version_no, body from contract_clause_versions where clause_id=$1 and status='approved'`, [clauseId])).rows[0];
      if (!v) throw new BadRequestException({ code: 'clause_not_approved' });
      if ((await q.query('select 1 from legal_contract_clauses where contract_id=$1 and clause_id=$2', [contractId, clauseId])).rowCount) throw new ConflictException({ code: 'already_linked' });
      const pos = (await q.query('select coalesce(max(position),0)+1 as n from legal_contract_clauses where contract_id=$1', [contractId])).rows[0].n;
      await q.query('insert into legal_contract_clauses(contract_id,clause_id,version_no,position,body,added_by) values ($1,$2,$3,$4,$5,$6)', [contractId, clauseId, v.version_no, pos, v.body, u.id]);
      await this.audit.log(q, { companyId: u.companyId, actorId: u.id, action: 'contract.clause_added', entityType: 'legal_contract', entityId: contractId, after: { clause: c.code, version: v.version_no, position: pos } });
      return { contractId, clauseId, version: v.version_no, position: pos };
    });
  }

  async removeFromContract(u: AuthUser, contractId: string, clauseId: string) {
    await this.authz.assert(u.id, 'contracts.manage');
    return this.db.tx(async q => {
      const k = await this.contract(q, u, contractId, true);
      if (k.status !== 'draft') throw new ConflictException({ code: 'contract_not_draft' });
      const r = await q.query('delete from legal_contract_clauses where contract_id=$1 and clause_id=$2', [contractId, clauseId]);
      if (!r.rowCount) throw new NotFoundException({ code: 'clause_not_found' });
      return { contractId, clauseId, removed: true };
    });
  }

  async ofContract(u: AuthUser, contractId: string) {
    await this.authz.assertAny(u.id, 'contracts.read');
    await this.contract(this.db, u, contractId, false);
    return (await this.db.query(`select x.clause_id, c.code, c.title, x.version_no, x.position, x.body from legal_contract_clauses x join contract_clauses c on c.id=x.clause_id where x.contract_id=$1 order by x.position`, [contractId])).rows;
  }
}
