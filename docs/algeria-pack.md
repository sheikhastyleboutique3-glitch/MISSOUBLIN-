# Algeria pack (proposed legal values)

Settings → **Algeria pack**. Every value below was checked on **31 December 2026** against public sources (linked in the screen and in
`api/src/modules/settings/algeria-pack.ts`). **None has been reviewed by an accountant or a lawyer.** Nothing is applied by itself:
a person ticks items, gives a reason, and each item goes through its normal permission and audit.

| Item | Proposed | What happens | To confirm |
|---|---|---|---|
| VAT standard rate | 19 % (CTCA art. 21) | sets `orders.tax_rate_percent` | one rate for the whole order; the 9 % list (art. 23) and who invoices VAT |
| Weekly rest | Friday and Saturday | sets `hr.weekend_days` (already the default) | continuous-work companies |
| Fixed holidays | 1 Jan, 12 Jan (Yennayer), 1 May, 5 Jul, 1 Nov | added to the holiday calendar of the chosen year | — |
| Religious holidays | 1 Moharram, Achoura, Mawlid (1 day), Aïd El Fitr and Aïd El Adha (3 days, Loi 23-10) | **information only**: enter the dates after the official announcement | dates each year |
| SNMG | 24 000 DZD / month since January 2026 | information only | not yet checked against contracts |
| Payroll draft | CNAS 9 % employee; IRG monthly scale 0/23/27/30/33/35 % with 40 % abatement (1 000–1 500 DZD), exemption up to 30 000 DZD, smoothing 30 000–35 000 DZD (× 137/51 − 27 925/8), base rounded down to 10 DZD; CNAS employer 26 % | creates a **draft** rule set; still needs review, submission and two approvals | employer share (sources say 25 % or 26 %); disabled workers and retirees (smoothing to 42 500 DZD) not covered; allowances that are taxable but not contributory; rounding of IRG to the dinar |

The IRG steps are generic engine options (`adjust` on a brackets rule): any company can change the numbers in its draft.
Tested against the published examples: 50 000 DZD gross → CNAS 4 500, IRG 4 585; 60 000 DZD gross → IRG 7 042.
