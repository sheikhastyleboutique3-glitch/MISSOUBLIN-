# Payroll: what the system does, and what a professional must confirm

The system contains **no Algerian statutory rate, bracket, contribution, tax rule or labour-law formula**. It provides a controlled engine. Every legal rule is data that your company enters, that two different people approve, and that stays frozen once approved.

## What is configurable
- **Rule sets** (effective from a date): ordered rules of kind earning, deduction or employer cost. Each rule is a percentage, a fixed amount or progressive brackets, with optional minimum and maximum, and a base (gross, or base salary) from which earlier rule results (and the built-in `absence` line) can be subtracted. A rule marked *statutory* must carry its legal reference.
- **Settings** (all defaults are placeholders, not legal values): `hr.absence_day_divisor` (30), `hr.overtime_multiplier` (0 = overtime not paid until set), `hr.monthly_hours_divisor` (0 = hourly rate not configured), `hr.weekend_days` ([5,6]), `hr.late_grace_min` (10), `payroll.variance_flag_pct` (20).
- **Approval limits** are policy data, proposals only: rule sets need two approvers; payroll runs, adjustments and advances need one.

## Calculation order (per employee)
1. Base salary from the active contract, prorated by calendar days if the employee joined or left during the month (proposal, to be confirmed).
2. Contract earnings (prorated) and deductions (fixed).
3. Absence and unpaid leave: `base / absence_day_divisor x days`, from attendance (scheduled shifts without a record, minus approved leave and holidays).
4. Approved overtime, only if both the multiplier and the hours divisor are configured; otherwise it is reported as a warning and not paid.
5. Approved adjustments (bonus, commission, deduction, reimbursement).
6. The approved rule set, in order.
7. Salary-advance recovery, capped so that pay never goes below zero (a warning is shown when it is reduced).
A calculation that would produce negative pay fails as a whole and saves nothing.

## Workflow and separation of duties
prepare -> calculate -> verify attendance -> review -> finance validation -> management approval -> payment recorded -> payslips released.
Whoever prepared, calculated or verified a run cannot review it; none of those or the reviewer can validate it; none of them can approve it; the preparer cannot record payment. After review the figures are sealed in the database (items, lines and rules cannot be edited or deleted). Payroll runs are never deleted. Viewing salary data and exporting bank details are logged.

## Must be confirmed by a qualified Algerian accountant / labour-law professional before real payroll
- Social-security contribution rates and bases, and who bears them.
- Income-tax (IRG) brackets, deductions and the treatment of each allowance.
- Overtime multipliers, the monthly hours divisor, night and holiday work rules.
- Paid-leave accrual and public-holiday calendar; weekend definition.
- Treatment of absence, lateness, partial months, terminations and end-of-contract payments.
- Payslip mandatory content and document retention.
- Whether advances may be recovered in the proposed way and at what cap.
