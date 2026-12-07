---
id: "code-review"
title: "Code Review"
trigger: "A change (PR / diff) needs review before merging"
uses_rules: [00_core, 02_programming, 06_testing, 08_security]
version: 0.1.0
---

# Workflow: Code Review

Review the change, not the author. Goal: catch what matters, teach what helps, merge what's ready.

## 1. Load intent and context

- Read the stated intent (PR description / task). **STOP:** no stated intent → ask for it; you cannot review "against nothing".
- Load `memory/conventions.md`; query the graph for the modules the diff touches and their dependents.

## 2. Scope check

- Does the diff match the stated intent? Flag anything unrelated (drive-by changes) for extraction to its own PR.
- Oversized diff (> ~400 lines of real change): suggest splitting before deep review — review quality collapses with size.

## 3. Correctness pass (the one that matters most)

- Logic and boundary cases: empty, NULL, zero rows, off-by-one (rule `06_testing` boundaries).
- Error handling at I/O and input boundaries; no silent catches.
- Tests: present, meaningful (behavior, not implementation), and would they fail if the code broke?

## 4. Consistency pass

- `memory/conventions.md` respected: naming, structure, commit format.
- No new debt: files crossing 300 lines, dead code, commented-out blocks, copy-paste.

## 5. Feedback, ordered by severity

- **Blockers**: bugs, data loss risks, security, broken tests — must fix before merge.
- **Suggestions**: better design or clarity — author decides.
- **Nits**: style detail — never block a merge over these.
- Every comment concrete, with a proposed fix. Honest and kind are not opposites.

## 6. Close

- Verdict: approve / request changes, with the blocker list explicit.
- If the review revealed a recurring pattern: propose a new rule or convention entry.
- Report: verdict, blockers found, what was NOT reviewed (and why).
