---
id: "verify"
title: "Verification Protocol"
version: 0.1.0
---

# Verify — no "done" without evidence

"It's ready" is a claim. Evidence is commands executed and outputs captured. A change that was never run is not done — it is speculation with good syntax.

## Required evidence (into `artifacts/<task-slug>/05_verify.md` or the closure report)

- **What was executed**: exact commands, verbatim.
- **What came out**: captured output — test results, run logs, before/after numbers. Paste, don't paraphrase.
- **Acceptance criteria**: each criterion from the spec, checked against observed behavior.
- **What was NOT verified**: explicitly listed, with the reason (no environment, needs credentials, out of scope). An honest gap is acceptable; a silent one is not.

## The bar by route

- **inline**: run the change or state plainly that you couldn't. One line of evidence beats zero.
- **subagent / full-flow**: full evidence log + the relevant checklist (`checklists/code.md`, `checklists/testing.md`) executed honestly.
- **Bug fixes**: the regression test must FAIL on pre-fix code and PASS after — both runs captured (rule `06_testing`).

## Test-first discipline

For full-flow implementation, the test plan from *design* is written as failing tests before the implementation makes them pass (red → green → refactor). The agent does not get to skip red — a test that never failed proves nothing.
