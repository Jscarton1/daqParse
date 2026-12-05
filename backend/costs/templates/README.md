# Estimate template workbooks (not in git)

The "Start from" picker on the Estimate page copies a company template sheet
into a new estimate: its crew, mark-ups and priced lines. The workbooks hold
company pricing, so they are **ignored by git** (`*.xlsx` in `.gitignore`) and
have to be copied into this folder by hand:

| File | Sheets used |
| --- | --- |
| `estimate_templates.xlsx` | `Estimate (ACIP Piles)`, `Estimate (Helicals)`, `Estimate (MP)`, `Estimate (SP&L)`, `Estimate (RI)`, `Estimate (VSC)`, `Estimate (Soil Nails)` |
| `soe_templates.xlsx` | `TSOE`, `PSOE` |

Each sheet uses the same layout as an uploaded estimate. The list of
templates is `TEMPLATES` in `costs/estimate_templates.py`.

Without the files the app still works:

- the picker offers only the soil mixing and jet grout calculators (and an
  empty sheet);
- estimates made by the calculators get generic, unpriced indirect lines
  instead of the ones from the `Estimate (VSC)` sheet.
