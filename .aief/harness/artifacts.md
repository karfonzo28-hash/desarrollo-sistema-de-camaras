---
id: "artifacts"
title: "Artifact Store Protocol"
version: 0.1.0
---

# Artifacts — the chat is NOT the source of truth

Everything a phase produces lives on disk. If the session dies mid-task, the next session resumes from artifacts — not from scrolling chat history.

## Location and naming

```text
artifacts/
└── <task-slug>/              # kebab-case, e.g. add-export-endpoint/
    ├── 01_problem.md          # understand
    ├── 02_proposal.md         # propose
    ├── 03_spec.md             # specify
    ├── 04_design.md           # design
    ├── 05_verify.md           # verify evidence
    └── progress.md            # long tasks: what's done, what's next
```

`artifacts/` sits at the project root, versioned in git — specs and evidence are project knowledge, same as `memory/`.

## Lifecycle

- **Active**: the task is in flight; artifacts update as phases complete.
- **Done**: task closed — artifacts stay as the permanent record of *why* the code is the way it is. Do not delete them; they are the cheap answer to next year's "why does this work like this?".
- Durable knowledge graduates upward: architectural decisions → `memory/decisions.md`; new gotchas → `memory/CONTEXT.md`; metric definitions → `memory/glossary.md`. Artifacts are the working record, memory is the distilled truth.

## Rules

- Collapsed phases (per `phases.md`) produce one merged artifact — numbered by the earliest phase.
- `progress.md` is mandatory for any task spanning more than one session: completed steps checked off, next step named. This is what makes resuming instant.
- Inline-route tasks (per `delegation.md`) produce no artifacts — that's the point of the route.
