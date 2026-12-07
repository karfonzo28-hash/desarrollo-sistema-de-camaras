---
id: "data-analysis"
title: "Data Analysis"
trigger: "A data question needs an answer that informs a decision"
uses_rules: [00_core, 01_analysis, 10_data_science, 11_sql]
version: 0.1.0
---

# Workflow: Data Analysis

## 1. Frame the question

- What **decision** does this analysis inform? An analysis nobody acts on is decoration.
- State the hypothesis: "I believe X happens because Y."
- **STOP:** if the metric definition, time range, or segment is ambiguous, ask before querying. A precise answer to a vague question is still wrong.

## 2. Locate the data (memory → graph → code)

- Check `memory/glossary.md` for metric definitions already agreed; the graph for where the data lives.
- Confirm the source is the source of truth (not a stale export — see PokeMetrics CSV lesson).

## 3. First contact (rule `10_data_science`)

- `dtypes`, null counts, duplicates, row count vs. expectation, distribution of the key metric.
- Set the **sanity anchor**: one known total the results must reconcile against.

## 4. Analyze

- Simplest tool that answers: pivot table > SQL `GROUP BY` > pandas > model.
- Iterate on the hypothesis: confirmed, refuted, or refined — all three are valid findings.

## 5. Validate before believing

- Anchor check: do the aggregates reconcile?
- Data-shaped traps: JOIN duplicates, NULLs, casts (rule `07_debugging` order).
- Try one counter-hypothesis: what else would produce this pattern?

## 6. Communicate and close

- Lead with the finding, then the caveat, then the method. One message per chart.
- State uncertainty: sample size, missing data, what would change the conclusion.
- Persist knowledge: new metric definitions → `memory/glossary.md`; reusable queries/gotchas → project notes.
- Report: question, finding, confidence, recommended action.
