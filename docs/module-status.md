# Module status (honest labels)

Labels: Not started, In development, Implemented (code + tests, not yet verified end to end), Verified, Requires external integration, Blocked.

| Module | Status | Notes |
|---|---|---|
| Identity, RBAC, scopes, audit, approvals, settings, MFA, i18n, rate limit | Implemented | Tests on PGlite + migrations on real PostgreSQL in CI. No UI yet. |
| Customers (register, phone OTP, addresses) | Implemented | **Requires external integration**: SMS provider. Production uses an adapter that fails loudly until one is configured. |
| Merchants (register, approval, branches) | Implemented | Legal documents upload not started (needs file storage). Opening hours stored but not enforced; only "accepting orders" is. |
| Catalog (categories, products, variants, stock) | Implemented | Product images not started. Reviews/ratings and favorites not started. |
| Cart and checkout (COD only) | Implemented | Coupons/discounts: discount stays 0. VAT rate setting defaults to 0 until the accountant confirms the legal rate. |
| Orders (configurable transitions, events, stock restore) | Implemented | Driver steps (out_for_delivery, delivered, failed) exist in the graph but have no endpoints until Phase 3. COD collection not recorded yet. |
| Online payments (CIB, Edahabia, BaridiMob) | Requires external integration | Not started. Nothing simulated. |
| Drivers (register, approval, zones, availability, location) | Implemented | **Identity documents and driving licence upload not started** (needs file storage); approval is a manual staff decision for now. Only the latest position is kept, no location history. |
| Dispatch (board, manual + automatic assignment, override reason, unassign, delayed list) | Implemented | Auto ranking: same zone, then nearest, then fewest active deliveries. Not modeled yet: parcel size/vehicle capacity, estimated travel time. |
| Parcels and tracking (unique random tracking no., append-only events, public tracking) | Implemented | QR/barcode scanning is represented by sending the scanned tracking number; no camera UI yet. |
| Delivery lifecycle (accept, pickup scan, delivery code, failure, COD collection) | Implemented | Cash is recorded per delivery and stays "unsettled" until the treasury module (Phase 6) records the handover. |
| Reviews | Implemented | One review per completed order; average shown in marketplace search. No moderation yet. |
| Fleet (vehicles, documents and expiry list, driver assignment, maintenance and costs) | Implemented | Expiry reminders are a query only; notifications need the workflow engine (Phase 8). Cost per delivery needs a vehicle-to-delivery link (not modeled). |
| Warehouses and inventory (warehouses by branch, locations, items with barcode, batch/expiry lots, receipts, issues FEFO, atomic transfers, damage/missing/correction by approval, stock counts with approval, min/max, expiry, valuation) | Implemented | Valuation = each lot at its own receipt cost (no averaging). Transfers are instant (no in-transit state). Counts do not freeze stock movements while counting; variances are applied as deltas. The 50,000 DZD one-approver limit is a **proposal** stored as editable policy data. Purchase receipts will link to procurement in Phase 6; merchant product stock stays separate. |
| CRM (customer list, computed segments, profile, notes, follow-ups, marketing consent) | Implemented | Segment rules (14/30/90 days, VIP 10 orders, high value 50,000 DZD, 3 complaints) are **proposals** kept as editable settings. Every profile view is audit-logged. Marketing is opt-in only; campaigns come in Phase 8. |
| Support tickets (11 categories, 7 statuses, claim/assign/transfer/escalate/resolve/close, internal notes, reopen window, satisfaction, metrics) | Implemented | Attachments/images not started (needs file storage). No SLA timers yet (Phase 8 workflow engine). |
| Refund decisions (ticket-linked, approval levels at 5,000 DZD, rejection, over-refund protection) | Implemented | **Decision only**: no money is paid back. Payout/reversal belongs to finance (Phase 6). The 5,000 DZD limit is a **proposal** stored as editable policy data. |
| In-app notifications | Implemented | Rendered in each user's own language. Push, SMS and email delivery need provider integrations. |
| Live chat (customer, merchant to support, driver to dispatch; queues, claim, transfer, escalate, internal notes, read receipts by polling, close, rating, search, chat to ticket) | Implemented | **Not implemented**: typing indicators and push delivery (need WebSocket and push provider), file/image attachments (need file storage). Clients poll `GET .../messages?after=`. |
| Support assistant | Implemented (rule-based) | **Requires external integration for language-model answers.** The default adapter is deterministic: it answers only from the customer's own order data and help articles the company published, opens tickets (never decides refunds), and hands over to a person when unsure. A language-model adapter can be plugged in through `AssistantPort` but is not configured. Darija quality was checked only against the keyword tests in this repo, not with real customers. Every turn is logged (personal data masked, append-only). |
| Knowledge base (help articles in 4 languages) | Implemented | Starts empty. The company must write the articles; no policies are invented. |
| Call log and callbacks | Implemented (log only) | **Calls are not recorded** (needs legal review of notice/consent and a telephony integration). No agent schedules or call quality monitoring yet (agent schedules come with HR, Phase 5). |
| Merchant settlements, refund payouts | Not started | Phase 6. |
| All web/mobile UIs | Not started | API only so far. |

Scenario D (customer complaint): all 10 steps run in one automated chain (chat opened, assistant responds, human receives the escalation, ticket created, agent reviews order history, refund decision approved by an authorized person, customer updated in their language, ticket closed, satisfaction recorded, support metrics update). Verified by automated API tests only. No UI exists, no real customers or language model were involved, and no money moves (refund payout is Phase 6). Label: **Implemented, tested at API level**.

Scenario A (customer order): steps 1-13, 15 and 16 are covered by one automated end-to-end test chain (register, merchant accepts, dispatch assigns, driver picks up and delivers with the customer code, order completes, payment/cash records update, customer reviews, staff and merchant read the history). Step 14 (merchant settlement calculation) is NOT implemented (Phase 6), and no UI exists. Scenario A is NOT passed yet.
