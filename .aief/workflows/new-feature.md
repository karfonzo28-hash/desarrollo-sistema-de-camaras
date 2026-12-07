---
id: "new-feature"
title: "New Feature"
trigger: "User requests new functionality"
uses_rules: [00_core, 01_analysis, 02_programming, 03_architecture, 06_testing]
version: 0.1.0
---

# Workflow: New Feature

## 1. Load context (memory → graph → code)

- Read `memory/CONTEXT.md`; pull `architecture.md` / `modules.md` if the feature touches structure.
- Query the knowledge graph (if available) for affected files and dependencies.
- **Fallback without graph:** targeted search only in modules named by `modules.md` — never scan the whole repo.
- *Output:* list of files that will be read/modified, and why.

## 2. Pre-analysis (rule `01_analysis`, mandatory)

- Comprehension → diagnosis → 1–3 hypotheses → strategy → validation plan.
- **STOP:** if the goal is ambiguous or two hypotheses tie, halt and ask the user.
- *Output:* chosen approach in 3–5 lines, stated to the user before coding.

## 3. Design the smallest version

- Define the minimal slice that delivers the feature's value.
- Anything beyond the slice goes to `memory/roadmap.md` backlog, not into the code.
- *Output:* scope statement — what is IN and what is OUT.

## 4. Implement

- Small steps, one concern per change, following `02_programming` and language rules in scope.
- New public behavior gets a test alongside it, not "later".

## 5. Validate

- Run tests / execute the change. If execution is impossible, say so explicitly.
- Check against the feature's acceptance criteria from step 2.

## 6. Close

- Update `memory/CONTEXT.md` (current focus, modules if changed).
- If an architectural decision was made: add entry to `memory/decisions.md`.
- Report: what was done, files affected, risks, next steps.
