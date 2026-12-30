-- Support tickets can carry attachments (photos of a damaged parcel, a receipt...). Same storage and rules as every other file.
alter table files drop constraint files_purpose_check;
alter table files add constraint files_purpose_check check (purpose in ('driver_document','merchant_document','product_image','contract_document','candidate_cv','employee_document','ticket_attachment'));
