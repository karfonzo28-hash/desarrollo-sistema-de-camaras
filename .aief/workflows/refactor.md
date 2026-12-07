---
id: "refactor"
title: "Refactor"
trigger: "Code needs restructuring WITHOUT changing behavior"
uses_rules: [00_core, 01_analysis, 02_programming, 03_architecture, 06_testing]
version: 0.1.0
---

# Workflow: Refactor

Golden rule: **a refactor changes structure, never behavior.** If behavior changes, it's a feature or a fix — use those workflows.

## 1. Justify the debt

- Name the specific debt: file over 300 lines, duplication, mixed concerns, misleading names.
- **STOP:** if this refactor emerged mid-task ("while I'm here..."), do NOT do it now. Note it in `memory/roadmap.md` and finish the original task first.

## 2. Build the safety net FIRST

- Verify tests cover the current behavior of the code being touched.
- No tests? Write **characterization tests** (assert what it does today, even if ugly) BEFORE moving a single line. Refactoring without a net is gambling.

## 3. Load context (memory → graph → code)

- Query the graph: who depends on this code? Every dependent is a potential breakage.
- Read `memory/architecture.md` — confirm the target shape doesn't violate declared boundaries.
- Restructuring the project's shape? Consult rule `03_architecture` for the target level — and its signals for when NOT to escalate.
- *Output:* list of dependents + the target structure in 3–5 lines.

## 4. Plan small, reversible steps

- Sequence of behavior-preserving transformations (extract, rename, move, inline).
- Each step must leave the test suite green. If a step can't, split it.

## 5. Execute step by step

- Run tests after EVERY step, not at the end.
- Never mix refactor and behavior change in the same commit.
- If tests go red and the fix isn't obvious in minutes: revert the step, rethink.

## 6. Close

- Confirm: same public API (or breaking changes explicitly documented).
- Update `memory/architecture.md` / `modules.md` if the shape changed; ADR if the change is architectural.
- Report: debt removed, steps taken, dependents verified, risks.
