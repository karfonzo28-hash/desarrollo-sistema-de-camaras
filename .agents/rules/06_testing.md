---
id: "06_testing"
title: "Testing Rules"
scope: domain
applies_to: [testing]
priority: 2
version: 0.1.0
---

# Testing Rules

## What to test

- Test **behavior**, not implementation: assert what the function promises, not how it does it.
- New public behavior ships with its test — not "later".
- Every bug fix ships with the regression test that would have caught it.
- Cover what breaks: logic, boundaries, error paths. Do not test trivial getters or the framework itself.
- Coverage percent is a smell detector, not a goal. 100% coverage of the wrong things is worth nothing.

## Boundaries to always probe

- Empty input, `None`/NULL, zero rows.
- First and last valid values, and one past each end (off-by-one lives there).
- Wrong types and malformed data.

## Determinism

- Mock at boundaries: network, clock (`time.sleep`), randomness, filesystem. A test that hits the real network is an integration test — label it as such and keep it separate.
- Tests must pass in any order, any machine, any hour. If a test is flaky, fixing it is priority over writing new ones.

## Test code is code

- Same quality standards as production: clear names (`test_<what>_<when>_<expected>`), no copy-paste sprawl, shared setup in fixtures.
- One logical assertion focus per test; if it needs a paragraph to name, split it.

## Honesty

- If something cannot be tested (or was not run), say so explicitly in the closure report — never imply green that wasn't executed.
