-- Who must acknowledge a policy. No row = every active staff member (as before). With rows: only staff whose employee record is in one of these departments.
create table policy_audience (
  policy_id uuid not null references policies(id),
  department_id uuid not null references departments(id),
  primary key (policy_id, department_id)
);
create index ix_policy_audience_department_id on policy_audience(department_id);
