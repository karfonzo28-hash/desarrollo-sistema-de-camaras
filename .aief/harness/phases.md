---
id: "phases"
title: "Phase DAG Protocol"
version: 0.1.0
---

# Phases — the mandatory sequence for full-flow tasks

```text
understand → propose → specify → design → implement → verify
```

No phase starts without its required inputs. No phase ends without writing its artifact (`artifacts.md`) and its handoff (`handoff.md`). An LLM's natural instinct is to jump straight to *implement* — this DAG exists to stop that.

## The phases

| Phase | Requires | Produces (artifact) |
| --- | --- | --- |
| **understand** | The raw request + memory + graph | Problem statement: goal, constraints, unknowns, open questions |
| **propose** | Problem statement | 1–3 approaches with trade-offs; recommendation with reasons |
| **specify** | Chosen approach | Spec: acceptance criteria, scope IN/OUT, edge cases |
| **design** | Spec | Design: components touched, data flow, test plan |
| **implement** | Design + test plan | The change itself + tests (rule `06_testing`) |
| **verify** | Implemented change | Evidence log per `verify.md` |

## Rules of movement

- **Forward**: only when the previous phase's artifact exists and its open questions are resolved (or explicitly accepted as risks).
- **Backward**: allowed and cheap — discovering in *design* that the spec is wrong means going back to *specify*, not patching silently.
- **Collapsing**: for medium tasks, *propose+specify* or *specify+design* may merge into one artifact — but say so in the handoff. *Understand* and *verify* never collapse away.
- **STOP gates**: end of *understand* and end of *propose* are natural human-checkpoint moments. In doubt, pause and ask (Execution Mode: default is pause-for-validation at these two gates; the human may say "run through").
