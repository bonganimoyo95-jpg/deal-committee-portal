// M6 financial engine. Pure functions: no DOM, no network, no storage.
// Money in dollars. Rates and LTV as whole percentages (9 means 9%). Term in whole years.
// See docs/modules/M6-financial-engine.md for the rules and edge cases.

export const DEFAULT_TERMS = Object.freeze({ rate: 9, term: 10, ltv: 80, dscrMin: 1.5 });

// Missing, empty or non-numeric values become NaN, so they can be detected.
const toNumber = v => {
  if (v === null || v === undefined || v === "") return NaN;
  return typeof v === "number" ? v : Number(v);
};

export function validateTerms(terms) {
  const t = { ...DEFAULT_TERMS, ...terms };
  if (!(t.ltv >= 0 && t.ltv <= 100)) return "Loan share must be between 0 and 100.";
  if (!(t.term > 0)) return "Loan term must be greater than 0 years.";
  if (!(t.rate >= 0)) return "Interest rate cannot be negative.";
  if (!(t.dscrMin > 0)) return "Minimum debt coverage must be greater than 0.";
  return null;
}

// Monthly payment on a fully amortising loan. Returns null for invalid inputs.
export function monthlyPayment(principal, annualRatePct, termYears) {
  const n = termYears * 12;
  if (!(principal >= 0) || !(n > 0)) return null;
  if (principal === 0) return 0;
  const r = annualRatePct / 100 / 12;
  if (r === 0) return principal / n;
  return principal * r / (1 - Math.pow(1 + r, -n));
}

export function computeMetrics({ price, sde }, terms = {}) {
  const t = { ...DEFAULT_TERMS, ...terms };
  const termError = validateTerms(t);
  if (termError) return { ok: false, error: termError };

  const p = toNumber(price);
  const s = toNumber(sde);
  if (!Number.isFinite(p) || p < 0) return { ok: false, error: "Asking price is missing or negative." };

  const warnings = [];
  const hasSde = Number.isFinite(s) && s >= 0;
  if (!hasSde) warnings.push("SDE not stated.");

  const loan = p * t.ltv / 100;
  const equity = p - loan;
  const monthly = monthlyPayment(loan, t.rate, t.term);
  const annualDebt = monthly * 12;

  const multiple = hasSde && s > 0 ? p / s : null;
  const dscr = hasSde && s > 0 && annualDebt > 0 ? s / annualDebt : null;
  const meetsDscr = dscr === null ? null : dscr >= t.dscrMin;

  return {
    ok: true,
    price: p,
    sde: hasSde ? s : null,
    loan,
    equity,
    monthly,
    annualDebt,
    multiple,
    dscr,
    meetsDscr,
    warnings
  };
}
