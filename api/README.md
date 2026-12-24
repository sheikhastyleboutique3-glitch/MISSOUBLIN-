# MISSOUBLIN API (Phase 1: foundation)
Modular monolith (NestJS + PostgreSQL). Implemented: auth (login, lockout, rotating refresh tokens), RBAC with company/branch/department scope, branches and departments, users, role assignment through an approval engine with separation of duties, append-only audit log, per-user language, 4-language catalog with completeness check.

Commands: `npm test`, `npm run typecheck`, `npm run i18n:check`, `npm run build`. Tests run on PGlite (WASM PostgreSQL); CI also applies migrations to real PostgreSQL 16.
First company: set `DATABASE_URL, OWNER_EMAIL, OWNER_PASSWORD` and run `node dist/db/bootstrap-cli.js`.
