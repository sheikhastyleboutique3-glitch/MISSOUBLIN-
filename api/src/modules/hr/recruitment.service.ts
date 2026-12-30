import { pageSql } from '../../common/paging';
import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { Db, DB, Queryable } from '../../db/db';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../identity/auth.service';
import { EmployeesService } from './employees.service';
import { HrAccess } from './hr-access';

const NEXT: Record<string, string[]> = { applied: ['screening', 'rejected'], screening: ['interview', 'rejected'], interview: ['offer', 'rejected'], offer: ['hired', 'rejected'], hired: [], rejected: [] };

@Injectable()
export class RecruitmentService {
  constructor(@Inject(DB) private readonly db: Db, private readonly access: HrAccess, private readonly audit: AuditService, private readonly employees: EmployeesService) {}

  private read(u: AuthUser) { return this.access.authz.assert(u.id, 'hr.recruitment.read'); }
  private manage(u: AuthUser) { return this.access.authz.assert(u.id, 'hr.recruitment.manage'); }

  async createVacancy(u: AuthUser, d: { title: string; departmentId?: string; branchId?: string; description?: string; openings?: number }) {
    await this.manage(u);
    return (await this.db.query('insert into job_vacancies(company_id,title,department_id,branch_id,description,openings,created_by) values ($1,$2,$3,$4,$5,$6,$7) returning *', [u.companyId, d.title, d.departmentId ?? null, d.branchId ?? null, d.description ?? null, d.openings ?? 1, u.id])).rows[0];
  }
  async setVacancyStatus(u: AuthUser, id: string, status: 'open' | 'closed') {
    await this.manage(u);
    const r = await this.db.query(`update job_vacancies set status=$3 where id=$1 and company_id=$2 and ($3='closed' or status in ('draft','closed')) returning id, status`, [id, u.companyId, status]);
    if (!r.rowCount) throw new NotFoundException({ code: 'vacancy_not_found' });
    return r.rows[0];
  }
  async listVacancies(u: AuthUser) { await this.read(u); return (await this.db.query(`select v.*, (select count(*)::int from applications a where a.vacancy_id=v.id and a.stage='hired') as hired from job_vacancies v where company_id=$1 order by created_at desc`, [u.companyId])).rows; }

  async addCandidate(u: AuthUser, d: { fullName: string; phone?: string; email?: string; source?: string; notes?: string }) {
    await this.manage(u);
    return (await this.db.query('insert into candidates(company_id,full_name,phone,email,source,notes) values ($1,$2,$3,$4,$5,$6) returning *', [u.companyId, d.fullName, d.phone ?? null, d.email ?? null, d.source ?? null, d.notes ?? null])).rows[0];
  }
  async listCandidates(u: AuthUser, q?: string) {
    await this.read(u); const like = q ? `%${q.replace(/[\\%_]/g, m => '\\' + m)}%` : null;
    return (await this.db.query(`select * from candidates where company_id=$1 and ($2::text is null or full_name ilike $2 escape '\\') order by created_at desc ${pageSql(200)}`, [u.companyId, like])).rows;
  }

  async apply(u: AuthUser, vacancyId: string, candidateId: string) {
    await this.manage(u);
    const v = (await this.db.query('select status from job_vacancies where id=$1 and company_id=$2', [vacancyId, u.companyId])).rows[0];
    if (!v) throw new NotFoundException({ code: 'vacancy_not_found' });
    if (v.status !== 'open') throw new ConflictException({ code: 'vacancy_not_open' });
    if (!(await this.db.query('select 1 from candidates where id=$1 and company_id=$2', [candidateId, u.companyId])).rowCount) throw new NotFoundException({ code: 'candidate_not_found' });
    try { return (await this.db.query('insert into applications(vacancy_id,candidate_id) values ($1,$2) returning *', [vacancyId, candidateId])).rows[0]; }
    catch (e: any) { if (e.code === '23505' || String(e.message).includes('unique')) throw new ConflictException({ code: 'already_applied' }); throw e; }
  }

  private async app(q: Queryable, u: AuthUser, id: string, lock = false) {
    const a = (await q.query(`select a.*, v.company_id, v.title, v.branch_id, v.department_id, v.openings, v.status as vacancy_status from applications a join job_vacancies v on v.id=a.vacancy_id where a.id=$1 ${lock ? 'for update of a' : ''}`, [id])).rows[0];
    if (!a || a.company_id !== u.companyId) throw new NotFoundException({ code: 'application_not_found' });
    return a;
  }

  async listApplications(u: AuthUser, vacancyId: string) {
    await this.read(u);
    return (await this.db.query(`select a.id, a.stage, a.decision_reason, c.full_name, c.id as candidate_id,
        (select round(avg(score),1)::float from interviews i where i.application_id=a.id and i.status='done') as avg_score from applications a join candidates c on c.id=a.candidate_id
        join job_vacancies v on v.id=a.vacancy_id where a.vacancy_id=$1 and v.company_id=$2 order by a.created_at`, [vacancyId, u.companyId])).rows;
  }

  /** Moves a candidate forward one stage at a time. Hiring and rejection are decisions (see decide). */
  async advance(u: AuthUser, id: string, stage: 'screening' | 'interview' | 'offer') {
    await this.manage(u);
    return this.db.tx(async q => {
      const a = await this.app(q, u, id, true);
      if (!NEXT[a.stage].includes(stage)) throw new ConflictException({ code: 'invalid_stage', from: a.stage, to: stage });
      if (stage === 'offer' && !(await q.query(`select 1 from interviews where application_id=$1 and status='done'`, [id])).rowCount) throw new ConflictException({ code: 'interview_required' });
      await q.query('update applications set stage=$2 where id=$1', [id, stage]);
      return { id, stage };
    });
  }

  async scheduleInterview(u: AuthUser, id: string, d: { scheduledAt: string; interviewerId: string }) {
    await this.manage(u);
    return this.db.tx(async q => {
      const a = await this.app(q, u, id);
      if (!['screening', 'interview'].includes(a.stage)) throw new ConflictException({ code: 'invalid_stage', from: a.stage, to: 'interview' });
      const when = new Date(d.scheduledAt); if (isNaN(+when) || +when < Date.now() - 3600000) throw new BadRequestException({ code: 'invalid_date' });
      if (!(await q.query(`select 1 from users where id=$1 and company_id=$2 and user_type='staff' and status='active'`, [d.interviewerId, u.companyId])).rowCount) throw new BadRequestException({ code: 'unknown_reference' });
      await q.query(`update applications set stage='interview' where id=$1`, [id]);
      return (await q.query('insert into interviews(application_id,scheduled_at,interviewer_id) values ($1,$2,$3) returning *', [id, when, d.interviewerId])).rows[0];
    });
  }

  /** Only the assigned interviewer evaluates. */
  async evaluate(u: AuthUser, interviewId: string, d: { score: number; evaluation: string }) {
    const i = (await this.db.query(`select i.*, v.company_id from interviews i join applications a on a.id=i.application_id join job_vacancies v on v.id=a.vacancy_id where i.id=$1`, [interviewId])).rows[0];
    if (!i || i.company_id !== u.companyId || i.interviewer_id !== u.id) throw new NotFoundException({ code: 'interview_not_found' });
    if (i.status !== 'scheduled') throw new ConflictException({ code: 'interview_not_scheduled' });
    await this.db.query(`update interviews set status='done', score=$2, evaluation=$3 where id=$1`, [interviewId, d.score, d.evaluation]);
    return { id: interviewId, status: 'done' };
  }

  async myInterviews(u: AuthUser) {
    return (await this.db.query(`select i.id, i.scheduled_at, i.status, c.full_name, v.title from interviews i join applications a on a.id=i.application_id join candidates c on c.id=a.candidate_id join job_vacancies v on v.id=a.vacancy_id where i.interviewer_id=$1 order by i.scheduled_at`, [u.id])).rows;
  }

  /** Hiring decision. A hire creates the employee record (status onboarding); it needs an offer stage and a free opening. */
  async decide(u: AuthUser, id: string, d: { decision: 'hire' | 'reject'; reason: string; hireDate?: string; positionId?: string }) {
    await this.access.authz.assert(u.id, 'hr.recruitment.decide');
    return this.db.tx(async q => {
      const a = await this.app(q, u, id, true);
      if (d.decision === 'reject') {
        if (!NEXT[a.stage].includes('rejected')) throw new ConflictException({ code: 'invalid_stage', from: a.stage, to: 'rejected' });
        await q.query(`update applications set stage='rejected', decision_reason=$2, decided_by=$3 where id=$1`, [id, d.reason, u.id]);
        await this.audit.log(q, { companyId: u.companyId, actorId: u.id, action: 'application.rejected', entityType: 'application', entityId: id, reason: d.reason });
        return { id, stage: 'rejected' };
      }
      if (a.stage !== 'offer') throw new ConflictException({ code: 'invalid_stage', from: a.stage, to: 'hired' });
      if (!d.hireDate) throw new BadRequestException({ code: 'invalid_date' });
      const filled = (await q.query(`select count(*)::int as n from applications where vacancy_id=$1 and stage='hired'`, [a.vacancy_id])).rows[0].n;
      if (filled >= a.openings) throw new ConflictException({ code: 'vacancy_full' });
      const c = (await q.query('select full_name, phone, email from candidates where id=$1', [a.candidate_id])).rows[0];
      const emp = await this.employees.createIn(q, u.companyId, u.id, { fullName: c.full_name, phone: c.phone ?? undefined, email: c.email ?? undefined, hireDate: d.hireDate, branchId: a.branch_id ?? undefined, departmentId: a.department_id ?? undefined, jobPositionId: d.positionId });
      await q.query(`update applications set stage='hired', decision_reason=$2, decided_by=$3, employee_id=$4 where id=$1`, [id, d.reason, u.id, emp.id]);
      await this.audit.log(q, { companyId: u.companyId, actorId: u.id, action: 'application.hired', entityType: 'application', entityId: id, after: { employeeId: emp.id }, reason: d.reason });
      return { id, stage: 'hired', employeeId: emp.id, employeeNo: emp.employee_no };
    });
  }
}
