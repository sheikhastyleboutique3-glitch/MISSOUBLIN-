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
| Merchant settlements, refunds | Not started | Phase 6. |
| All web/mobile UIs | Not started | API only so far. |

Scenario A (customer order): steps 1-7 covered by automated tests (register, language, merchant, cart, checkout, merchant receives and accepts). Steps 8-16 (dispatch, delivery, payment record, settlement, review) are NOT done. Scenario A is NOT passed.
