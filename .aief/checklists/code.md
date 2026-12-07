# Checklist: Code — run before closing any coding task

## Correctness

- [ ] The change was executed/tested (or the report states explicitly why not)
- [ ] Edge cases considered: empty input, NULLs, zero rows, wrong types
- [ ] No regression: existing tests still pass

## Scope

- [ ] Only the agreed scope was touched — no drive-by refactors
- [ ] No dead code or commented-out blocks left behind
- [ ] New TODOs were moved to `memory/roadmap.md`, not left buried in code

## Quality

- [ ] Identifiers and commits in English
- [ ] No file crossed 300 lines without being flagged
- [ ] Errors handled at boundaries; no bare `except` / silent catch

## Context hygiene (AIEF)

- [ ] `memory/CONTEXT.md` updated if something important changed
- [ ] Architectural choices recorded (ADR or `memory/decisions.md`)
- [ ] Closure report delivered: what/files/risks/next steps
