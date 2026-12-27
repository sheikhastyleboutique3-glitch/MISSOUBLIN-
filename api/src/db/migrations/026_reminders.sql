-- Reminder jobs (gap 21). Each record remembers which reminder it already caused, so nobody is told twice.
alter table vehicle_documents add column alert_stage text check (alert_stage in ('soon','expired'));
alter table it_tickets add column due_alert text check (due_alert in ('soon','overdue'));
