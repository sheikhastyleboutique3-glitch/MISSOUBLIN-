# الخطة الرئيسية لقاعدة البيانات (Phase 0 - C)

## قواعد عامة
- PostgreSQL، المفاتيح UUID v7، كل جدول: `id, created_at, updated_at, created_by`، و`company_id` (+`branch_id` عند الحاجة) لعزل الفروع.
- المبالغ: `numeric(14,2)` مع `currency` (DZD افتراضياً). لا floats.
- السجلات المالية والتدقيق: append-only. التصحيح بقيد عكسي. لا حذف فيزيائي.
- حذف منطقي (`deleted_at`) للسجلات التشغيلية فقط.
- الملفات: بيانات وصفية في DB، المحتوى في S3.

## النطاقات والكيانات الأساسية (المالك)
- **Identity (identity):** users, roles, permissions, role_permissions, user_roles(scope), sessions, devices, auth_events, mfa_factors.
- **Organization (org):** companies, branches, departments, teams, job_positions, delegations.
- **Commerce:** customers, addresses, merchants (مالك: merchants)، merchant_branches, categories, products, variants, carts, orders, order_items, order_events, promotions, coupons. قيد: order_items.order_id FK، order_events append-only، تحويلات الحالة من جدول transitions.
- **Payments (payments):** payments(unique idempotency_key), payment_events, refunds. لا بطاقات خام.
- **Logistics:** drivers, vehicles, delivery_zones, delivery_assignments, parcels(unique tracking_no), tracking_events, warehouses, locations, stock_items, stock_movements(source,dest,qty,user,reason).
- **Support:** conversations, messages, tickets, ticket_events, satisfaction, call_records.
- **HR:** employees, employment_contracts, attendance_records, shifts, leave_types, leave_requests, leave_balances(ledger), payroll_runs, payroll_items, payslips, performance_reviews.
- **Finance:** accounts(chart), journal_entries, journal_lines (قيد: مجموع المدين = الدائن عند الترحيل), accounting_periods, bank_accounts, bank_transactions, expenses, settlements(merchant/driver), receivables, payables, cash_registers, cash_sessions.
- **Procurement/Assets:** suppliers, purchase_requests, purchase_orders, goods_receipts, supplier_invoices(unique supplier+invoice_no), assets, asset_assignments, maintenance_records.
- **Governance:** approval_flows, approval_requests, approval_steps, audit_events(immutable), risks, compliance_obligations, corrective_actions, contracts, contract_versions.
- **Growth:** campaigns, loyalty_ledger(entries فقط، الرصيد = مجموع)، subscriptions.
- **Platform/AI:** integrations, webhooks, jobs, workflow_definitions, workflow_runs, notifications, outbox_events, system_incidents, ai_interactions, knowledge_chunks(vector).

## قيود حرجة
1. توازن القيد المحاسبي (trigger + اختبار).
2. منع تعديل/حذف journal_lines المرحّلة وaudit_events وai_interactions (صلاحيات DB + triggers).
3. فصل المهام: من أنشأ الطلب الحساس لا يوافق عليه (فحص في approvals).
4. فهارس: (company_id, branch_id, created_at)، orders(status), parcels(tracking_no).
5. الرواتب والضرائب: جداول إعدادات بقواعد قابلة للتعديل ومؤرخة، لا قيم مضمنة في الكود.
