import test from "node:test";
import assert from "node:assert/strict";
import { computeMetrics, monthlyPayment, validateTerms, DEFAULT_TERMS } from "../assets/finance.js";

const close = (actual, expected, tol, msg) =>
  assert.ok(Math.abs(actual - expected) <= tol, `${msg}: expected ${expected} ± ${tol}, got ${actual}`);

// Listing 7177: price 500,000, SDE 175,000, terms from the default settings.
test("listing 7177 matches the expected figures", () => {
  const m = computeMetrics({ price: 500000, sde: 175000 }, DEFAULT_TERMS);
  assert.equal(m.ok, true);
  close(m.loan, 400000, 0.01, "loan");
  close(m.equity, 100000, 0.01, "equity");
  close(m.annualDebt, 60800, 60, "annual debt service");
  close(m.multiple, 2.857, 0.001, "multiple");
  close(m.dscr, 2.88, 0.01, "debt coverage");
  assert.equal(m.meetsDscr, true);
  assert.deepEqual(m.warnings, []);
});

test("monthly payment amortises the loan to zero", () => {
  const principal = 400000;
  const pay = monthlyPayment(principal, 9, 10);
  const r = 0.09 / 12;
  let balance = principal;
  for (let i = 0; i < 120; i++) balance = balance * (1 + r) - pay;
  close(balance, 0, 0.01, "balance after the full term");
});

test("zero interest rate divides the loan evenly", () => {
  assert.equal(monthlyPayment(120000, 0, 10), 1000);
});

test("minimum coverage boundary is inclusive", () => {
  const base = computeMetrics({ price: 500000, sde: 175000 }, DEFAULT_TERMS);
  const atMin = computeMetrics({ price: 500000, sde: base.annualDebt * 1.5 }, DEFAULT_TERMS);
  const below = computeMetrics({ price: 500000, sde: base.annualDebt * 1.5 * 0.99 }, DEFAULT_TERMS);
  assert.equal(atMin.meetsDscr, true);
  assert.equal(below.meetsDscr, false);
});

test("missing SDE leaves multiple and coverage empty, with a warning", () => {
  const m = computeMetrics({ price: 500000, sde: "" }, DEFAULT_TERMS);
  assert.equal(m.ok, true);
  assert.equal(m.multiple, null);
  assert.equal(m.dscr, null);
  assert.equal(m.meetsDscr, null);
  assert.ok(m.warnings.includes("SDE not stated."));
});

test("zero SDE is treated as no usable earnings", () => {
  const m = computeMetrics({ price: 500000, sde: 0 }, DEFAULT_TERMS);
  assert.equal(m.multiple, null);
  assert.equal(m.dscr, null);
});

test("missing or negative price is rejected", () => {
  assert.equal(computeMetrics({ price: null, sde: 175000 }).ok, false);
  assert.equal(computeMetrics({ price: -1, sde: 175000 }).ok, false);
});

test("zero price gives zero debt and no coverage", () => {
  const m = computeMetrics({ price: 0, sde: 175000 }, DEFAULT_TERMS);
  assert.equal(m.loan, 0);
  assert.equal(m.annualDebt, 0);
  assert.equal(m.dscr, null);
});

test("100 percent loan share leaves no equity", () => {
  const m = computeMetrics({ price: 500000, sde: 175000 }, { ltv: 100 });
  assert.equal(m.loan, 500000);
  assert.equal(m.equity, 0);
});

test("text numbers are converted", () => {
  const m = computeMetrics({ price: "500000", sde: "175000" }, DEFAULT_TERMS);
  assert.equal(m.loan, 400000);
});

test("invalid terms are rejected", () => {
  assert.ok(validateTerms({ ltv: 120 }));
  assert.ok(validateTerms({ term: 0 }));
  assert.ok(validateTerms({ rate: -1 }));
  assert.ok(validateTerms({ dscrMin: 0 }));
  assert.equal(computeMetrics({ price: 500000, sde: 175000 }, { term: 0 }).ok, false);
  assert.equal(validateTerms(DEFAULT_TERMS), null);
});
