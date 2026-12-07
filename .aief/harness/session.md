---
id: "session"
title: "Session Continuity Protocol"
version: 0.1.0
---

# Session — state survives the chat window

Sessions die: context fills up, windows close, days pass. The framework's promise is that the NEXT session resumes in minutes, not re-derives context for an hour.

## Closing a session (before ending, always)

1. Update `memory/CONTEXT.md` → *Current focus*: what's in flight, what's next, what must not be touched.
2. Task in flight? Update its `artifacts/<task-slug>/progress.md`: steps completed (checked), next step named, any half-done state flagged loudly.
3. Decisions taken this session with lasting weight -> `memory/decisions.md` (one-liner each; details already live in artifacts).
4. Anything that surprised you -> `memory/CONTEXT.md` *Known issues* or a proposed rule.
5. Framework friction or bugs: If a rule, workflow, or tool caused friction or unexpected behavior, remind the user to log it with `aief feedback` (or record it in `FEEDBACK.md`).

Sixty seconds of closing discipline saves the next session an hour of archaeology.

## Opening a session

1. Standard context load (contract): `memory/CONTEXT.md` → graph → code.
2. If *Current focus* names an active task: read its `progress.md` and latest handoff — resume from there. Do NOT redo completed steps.
3. If reality contradicts memory (files changed outside the framework): trust reality, update memory, say so.

## Long-running tasks

`progress.md` is the continuity ledger: every completed step gets checked off WHEN completed, not at session end. If the session dies mid-step, the ledger still shows the truth.
