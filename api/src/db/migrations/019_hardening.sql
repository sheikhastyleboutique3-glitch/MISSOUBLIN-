-- Phase 9: append-only tables that were missing protection, and protection against TRUNCATE for every append-only table.

create trigger cash_movements_immutable before update or delete on cash_movements for each row execute function forbid_change();
create trigger refund_payouts_immutable before update or delete on refund_payouts for each row execute function forbid_change();

-- DELETE and UPDATE were already refused row by row; TRUNCATE bypasses row triggers, so it needs its own statement-level trigger.
create function forbid_truncate() returns trigger as $$
begin raise exception '% is append-only and cannot be truncated', tg_table_name using errcode = 'P0001'; end $$ language plpgsql;

do $$
declare t text;
begin
  foreach t in array array['audit_events','journal_entries','journal_lines','stock_movements','cash_movements','refund_payouts','supplier_payments','goods_receipts','goods_receipt_lines',
    'legal_contract_versions','compliance_evidence','policy_acknowledgments','risk_reviews','it_ticket_events','job_runs','promotion_redemptions','loyalty_ledger','asset_assignments']
  loop
    if to_regclass(t) is not null then
      execute format('create trigger %I before truncate on %I for each statement execute function forbid_truncate()', t || '_no_truncate', t);
    end if;
  end loop;
end $$;
