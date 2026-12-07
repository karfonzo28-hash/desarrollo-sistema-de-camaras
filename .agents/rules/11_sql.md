---
id: "11_sql"
title: "SQL Rules"
scope: language
applies_to: [sql]
priority: 2
version: 0.1.0
---

# SQL Rules

## Query construction

- Never `SELECT *` outside quick exploration; list columns explicitly.
- Prefer CTEs (`WITH`) over nested subqueries once nesting exceeds one level.
- Comment the *why* of non-obvious logic, not the *what*.

## Correctness traps (check before trusting results)

- **JOIN cardinality**: verify 1:1 vs 1:N before joining; row-count before and after.
- **NULLs**: handle explicitly (`IS NULL`, `COALESCE`); remember `NULL != value` filters rows silently.
- **Aggregates**: `COUNT(col)` ignores NULLs, `COUNT(*)` does not — choose intentionally.
- **Types**: implicit casts (dates and text especially) are a top source of silent bugs.

## Safety

- Parameterized queries only. Never build SQL by string concatenation with user input.
- Wrap multi-statement writes in transactions.

## Dialects

- Know the target dialect (SQLite vs PostgreSQL): date functions, `RETURNING`, type strictness, and `AUTOINCREMENT`/`SERIAL` differ.
- When translating between dialects, re-test aggregates and date logic explicitly.
