# Contributing / المساهمة

Read [`AGENTS.md`](AGENTS.md) first: it holds the project rules (permissions on the server, no legal or tax values
from memory, append-only financial and audit records, every UI text in four languages, no secrets in code).

## Workflow
- Work on a branch, open a pull request into `main`. Pull requests are squash-merged once CI is green.
- One subject per pull request. Describe what changed, what was tested and what was not.
- Never commit `.env`, keys, keystores or customer data.

## Checks to run before pushing
```bash
cd api && npm ci && npm run typecheck && npm run i18n:check && npm test && npm run build
cd ../web && npm ci && npm run typecheck && npm run i18n:check && npm test && npm run build
```
- A feature is not "done" without a test that proves it. For rules that protect money, data or access,
  break the rule on purpose once and confirm a test fails.
- API error messages: `api/src/i18n/locales/*.json` (`error.<code>`), in dz, ar, fr and en.
- UI text: add it to `web/scripts/strings.py`, then `python3 scripts/strings.py`. Do not edit the generated JSON.
- Database changes: a new numbered file in `api/src/db/migrations/`. Migrations only go forward; never edit one already merged.
- A new public (no sign-in) route must be added to the reviewed list in `api/test/hardening.test.ts`.
- After changing routes or DTOs: `cd api && npm run build && npm run openapi`, and commit `docs/openapi.json` (CI checks it).

## المساهمة بالعربية
اقرأ `AGENTS.md`. فرع لكل تغيير، ثم Pull Request نحو `main`. شغّل الفحوصات أعلاه، واكتب اختباراً لكل ميزة، وكل نص بأربع لغات، ولا أسرار في الكود.
