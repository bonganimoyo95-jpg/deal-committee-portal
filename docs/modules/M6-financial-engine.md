# M6: Financial engine

## Purpose
Turn a deal's asking price and SDE into the numbers the committee uses to judge affordability: the earnings multiple, the loan, the equity needed, annual debt service, and debt coverage. Pure logic only: no database, no DOM, no network.

## Location
- `assets/finance.js` (the module)
- `tests/finance.test.mjs` (tests, run with `node --test tests/`)

## Inputs
| Input | Unit | Source |
|---|---|---|
| `price` | dollars | Deal record, `asking_price` |
| `sde` | dollars | Deal record, `sde` |
| `terms.rate` | annual %, e.g. 9 means 9% | Settings, `rate` |
| `terms.term` | years, whole number | Settings, `term` |
| `terms.ltv` | % of price financed, e.g. 80 | Settings, `ltv` |
| `terms.dscrMin` | multiple, e.g. 1.5 | Settings, `dscrMin` |

## Formulas
- **Loan** = price × ltv / 100
- **Equity needed** = price − loan
- **Monthly payment** (standard amortising loan): with r = rate / 12 / 100 and n = term × 12, payment = loan × r / (1 − (1 + r)^−n). If r = 0, payment = loan / n.
- **Annual debt service** = monthly payment × 12
- **Earnings multiple** = price / SDE
- **Debt coverage (DSCR)** = SDE / annual debt service
- **Meets minimum** = DSCR ≥ dscrMin

Only SDE is used in v1. Normalized EBITDA is displayed but not used, because the listings don't give it consistently.

## Edge cases and expected behaviour
| Case | Result |
|---|---|
| SDE missing or 0 | Multiple and DSCR are null. `meetsDscr` is null. Warning: "SDE not stated." |
| Price missing or negative | `ok: false` with an error message. Nothing else is calculated. |
| Price 0 | Loan 0, equity 0, annual debt 0. DSCR is null (no debt to cover). |
| LTV 100 | Loan equals price, equity 0. |
| Rate 0 | Payment is loan / n. |
| DSCR exactly equal to the minimum | `meetsDscr` is true. |
| Invalid terms (LTV outside 0 to 100, term ≤ 0, rate < 0, dscrMin ≤ 0) | `validateTerms` returns an error. The engine refuses to calculate. |
| Text numbers such as "500000" | Accepted and converted. Empty strings and non-numbers count as missing. |

Results are not rounded inside the engine. Rounding happens only when a value is displayed.

## Output shape
```
{
  ok: true,
  price, sde,            // numbers or null
  loan, equity,
  monthly, annualDebt,
  multiple,              // number or null
  dscr,                  // number or null
  meetsDscr,             // true, false or null
  warnings: []           // plain-language notes
}
```
On invalid input: `{ ok: false, error: "..." }`.

## Acceptance tests
1. **Listing 7177:** price 500,000, SDE 175,000, terms 9% / 10 years / 80% / 1.5x.
   - Loan 400,000; annual debt service about 60,800; multiple 2.86x; DSCR about 2.88x; meets minimum true.
2. **Amortisation check:** paying the monthly amount for n months leaves a balance of 0 (within a cent).
3. **Zero-rate check:** a 120,000 loan over 10 years at 0% gives 1,000 a month.
4. **Boundary check:** SDE set to exactly the minimum multiple of debt service gives `meetsDscr` true; 1% less gives false.
5. **Missing SDE:** multiple and DSCR are null, with the warning present.
6. **Invalid terms:** each invalid term is rejected with an error.

## Integration
`assets/app.js` replaces its inline `metrics()` with a call to `computeMetrics()`, using the thresholds from Settings. Field names are unchanged, so the pipeline and deal pages keep working.

## Out of scope for M6
- Cash after replacement management and capex (needs a model of hired staff; later module)
- Tax, closing costs, working capital
- Scoring and recommendations (M8)
