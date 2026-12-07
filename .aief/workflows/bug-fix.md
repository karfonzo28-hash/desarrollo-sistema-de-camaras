---
id: "bug-fix"
title: "Bug Fix"
trigger: "Something behaves incorrectly"
uses_rules: [00_core, 01_analysis, 02_programming, 07_debugging, 06_testing]
version: 0.1.0
---

# Workflow: Bug Fix

## 1. Reproduce first

- Confirm the bug with a concrete case: input → expected vs. actual.
- **STOP:** if it cannot be reproduced, do not "fix" anything. Gather more information.
- *Output:* minimal reproduction (steps or failing snippet).

## 2. Load context (memory → graph → code)

- Read `memory/CONTEXT.md` — check *Known issues* first: it may be a documented gotcha, not a bug.
- Query the graph for the modules involved in the failing path; without graph, follow `modules.md`.
- *Output:* suspect list, ranked.

## 3. Find the root cause

- Trace from symptom to cause; never patch the symptom.
- **Data-shaped bugs** (wrong numbers, missing rows): check JOIN duplicates, NULL handling, type casts, and data leakage BEFORE suspecting logic (rule `01_analysis`).
- *Output:* one-sentence root cause. If you cannot state it in one sentence, you have not found it.

## 4. Fix minimally

- Smallest change at the root cause, per `00_core` minimal intervention.
- Resist drive-by refactors — note them in `memory/roadmap.md` instead.

## 5. Prove it

- Add the regression test that would have caught this bug; run it plus the existing suite.
- Re-run the reproduction from step 1 to confirm it now passes.

## 6. Close

- Update `memory/CONTEXT.md` *Known issues* (remove or annotate).
- If the bug revealed a recurring pattern: propose a new rule for `rules/`.
- Report: root cause, fix, files affected, risks, next steps.
