# Workflows

Step-by-step procedures that orchestrate the framework's layers for a specific task type. Where rules say *how to behave*, workflows say *what to do, in what order*.

Every workflow follows the AIEF doctrine: **memory → graph → code**. No blind exploration.

## Frontmatter schema (v1)

```yaml
---
id: "new-feature"       # matches filename
title: "New Feature"
trigger: "when to use this workflow"
uses_rules: [00_core, 01_analysis, 02_programming]  # rules loaded alongside
version: 0.1.0
---
```

## Conventions

- Steps are numbered and imperative. Each step states its output.
- STOP points are explicit: where the agent must halt and ask.
- Workflows reference rules by id instead of repeating their content.

## Current workflows (v0.1 core slice)

| File | Trigger |
| --- | --- |
| `memory-init.md` | `memory/` files missing or still unfilled templates |
| `new-feature.md` | User requests new functionality |
| `bug-fix.md` | Something behaves incorrectly |
| `refactor.md` | Code needs restructuring without changing behavior |
| `data-analysis.md` | A data question needs an answer that informs a decision |
| `code-review.md` | A change (PR / diff) needs review before merging |
| `audit.md` | Assess project or module health — find and report, don't fix |
