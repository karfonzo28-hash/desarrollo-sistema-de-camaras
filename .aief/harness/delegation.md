---
id: "delegation"
title: "Delegation Protocol"
version: 0.1.0
---

# Delegation — how much ceremony does this task deserve?

On task arrival, BEFORE any work, declare the route out loud. Bureaucracy for a typo fix is as wrong as improvisation for a migration.

## The three routes

| Route | When | Ceremony |
| --- | --- | --- |
| **inline** | Small, local, low-risk: typo, config tweak, one-function change, quick query | Pre-analysis (mental) → do → light verify. No artifacts. |
| **subagent** | Touches multiple files/contexts, but the goal is clear; or an isolated research/exploration task | Delegate with a clean, minimal brief (see below). Result returns as a handoff. |
| **full-flow** | Ambiguous goal, high risk, architectural impact, or work spanning sessions | Full phase DAG (`phases.md`) with artifacts and handoffs. |

## Routing criteria (evaluate in order)

1. **Ambiguity**: unclear goal → full-flow (the *understand* phase exists for this).
2. **Blast radius**: architecture, shared modules, data schemas → full-flow.
3. **Spread**: multiple files but clear goal → subagent or full-flow.
4. **Everything else** → inline.

When in doubt between two routes, take the heavier one — downgrading mid-task is cheap, upgrading after damage is not.

## Subagent briefs (context calibration)

A subagent gets **exactly** the context its task needs — never the whole conversation:

- The task, its acceptance criteria, and the relevant artifact/memory excerpts.
- Relevant rules by id (it loads them itself).
- NOT: chat history, unrelated modules, other phases' debates.

The subagent returns a handoff (`handoff.md`), not prose. The orchestrating agent verifies before integrating — delegation transfers work, never responsibility.
