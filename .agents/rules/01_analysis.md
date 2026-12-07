---
id: "01_analysis"
title: "Pre-Analysis Protocol"
scope: global
applies_to: all
priority: 1
version: 0.1.0
---

# Pre-Analysis Protocol

## Mandatory before writing code or changing architecture

1. **Comprehension** — What is the real goal? Where is the ambiguity?
2. **Diagnosis** — What dependencies exist? Is there relevant technical debt?
3. **Hypotheses** — Propose 1–3 approaches, weighing simplicity, maintainability, and risk.
4. **Strategy** — Pick the most stable and explainable option.
5. **Validation** — Anticipate failure modes before touching code.

**STOP rule:** if this protocol was not completed, do not write code or modify architecture. Stop and ask.

**Exception:** quick factual queries and trivial changes (typo fix, cosmetic tweak).

## Data analysis mindset

- Hypothesis first: before opening the dataset, state "I believe X happens because Y".
- Analysis ≠ development: for exploration, 80% clean data is enough. Do not polish exploratory code.
- When a number looks wrong, debug the data before the syntax: JOIN duplicates, NULL handling, data leakage (future data), inconsistent types.

## Task closure

End every non-trivial task reporting: what was done (and its impact), files affected, risks/limitations, suggested next steps.
