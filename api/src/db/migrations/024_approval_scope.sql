-- Approver scope. A request may name the branch it concerns (the employee's branch, the warehouse's branch).
-- An approver whose role covers only some branches can decide requests of those branches only;
-- a request without a branch needs an approver with company-wide scope.
alter table approval_requests add column branch_id uuid references branches(id);
create index approval_requests_branch on approval_requests(branch_id) where branch_id is not null;
