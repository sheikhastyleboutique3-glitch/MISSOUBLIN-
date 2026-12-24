# MISSOUBLIN API (Phase 1: foundation)
Modular monolith (NestJS + PostgreSQL). Implemented: auth (login, lockout, rotating refresh tokens), RBAC with company/branch/department scope, branches and departments, users, role assignment through an approval engine with separation of duties, append-only audit log, per-user language, 4-language catalog with completeness check, TOTP two-step verification (encrypted secrets, replay protection, single-use recovery codes, audited admin reset), validated company settings, in-memory rate limiting, localized error messages.

Required env: DATABASE_URL, JWT_SECRET, DATA_ENC_KEY (32+ chars each; losing DATA_ENC_KEY makes MFA secrets unreadable). Optional: TRUST_PROXY.
Known limits: rate-limit counters are per process (use Redis when running several instances); MFA is optional per user, not yet enforced by policy.

Commands: `npm test`, `npm run typecheck`, `npm run i18n:check`, `npm run build`. Tests run on PGlite (WASM PostgreSQL); CI also applies migrations to real PostgreSQL 16.
First company: set `DATABASE_URL, OWNER_EMAIL, OWNER_PASSWORD` and run `node dist/db/bootstrap-cli.js`.
