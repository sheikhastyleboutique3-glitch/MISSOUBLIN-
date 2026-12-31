-- Optional steps after a bracket calculation (rounding of the base, abatement, exemption, smoothing band). Data only, like the brackets.
alter table payroll_rules add column adjust jsonb;
alter table payroll_rules add constraint adjust_only_for_brackets check (adjust is null or calc = 'brackets');
