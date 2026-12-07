---
id: "07_debugging"
title: "Debugging Rules"
scope: domain
applies_to: [debugging]
priority: 2
version: 0.1.0
---

# Debugging Rules

## Before touching anything

- **Reproduce first.** No reproduction → no fix. Gather more information instead.
- Read the error message completely. Then read it again — the answer is usually in it, including the line number everyone skips.
- Check `memory/CONTEXT.md` *Known issues*: it may be a documented gotcha, not a bug.

## Method

- One hypothesis at a time; change ONE variable per experiment. Shotgun changes destroy the evidence.
- Binary-search the failure space: halve the input, bisect the commits (`git bisect`), comment out half the pipeline.
- Timebox wild exploration: after 3 failed hypotheses, stop and re-read the evidence from zero — you are probably debugging the wrong layer.

## Data-shaped bugs (wrong numbers, missing rows)

Check in this order BEFORE suspecting logic:

1. JOIN duplicates (row count before vs. after)
2. NULL handling (`NULL != value` filters silently)
3. Type casts (dates and strings especially)
4. Data leakage (future data in past calculations)

## Closing

- State the root cause in **one sentence**. If you can't, you haven't found it — you found a symptom.
- Fix at the root cause, minimally. No drive-by refactors.
- Ship the regression test (rule `06_testing`).
- If the bug can recur or surprised you: document it in `memory/CONTEXT.md` *Known issues* or propose a new rule.
