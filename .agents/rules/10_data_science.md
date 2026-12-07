---
id: "10_data_science"
title: "Data Science Rules"
scope: domain
applies_to: [data]
priority: 2
version: 0.1.0
---

# Data Science Rules

## Before opening the data

- **Hypothesis first**: state "I believe X happens because Y" before the first query. Exploration without a hypothesis is scrolling.
- Know which mode you are in: **exploration** (80% clean is enough, speed wins) vs. **production pipeline** (full validation, tests, reproducibility). Never ship exploration code as pipeline.

## First contact with any dataset

Immediately after loading, check: `dtypes`, null counts, duplicate rows, row count vs. expectation, and the distribution of the key metric. Five minutes here prevents five hours later.

## Tool pragmatism

- The goal is the **decision**, not the code. Pivot table > pandas > model — use the simplest tool that answers the question.
- Do not build a model when a `GROUP BY` answers the question.

## Correctness traps

- **Leakage**: no future information in features; split train/test BEFORE fitting anything (including scalers).
- **Sanity anchor**: validate aggregates against a known total (e.g., sum of segments = reported total). One anchor per analysis, always.
- Correlation ≠ causation — write conclusions accordingly ("is associated with", not "causes").
- Report uncertainty honestly: sample size, missing data, and what would change the conclusion.

## Communication

- One message per chart; label directly on the data when possible.
- Start axes at zero when comparing magnitudes; say so explicitly when you don't.
- Lead with the finding, not the methodology — stakeholders decide, they don't grade homework.
