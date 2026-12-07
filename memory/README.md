# Memory

Persistent context layer. These files are **templates**: copy them into a target project and keep them updated at milestones (not every session).

## Reading order for agents

```text
1. memory/     → what the project IS (cheap, curated)
2. graph/      → what connects to what (structured)
3. code        → only the files the graph points to
```

An agent should never explore the repo blindly if memory and graph can answer first. This is the core context-engineering principle of AIEF.

## The pack (7 files)

| File | Answers |
| --- | --- |
| `CONTEXT.md` | Living summary — read this first, always |
| `architecture.md` | How is it built? Components, data flow |
| `modules.md` | What does each module do, and depend on? |
| `conventions.md` | How do we name, structure, and commit? |
| `decisions.md` | Why is it built this way? (ADR-lite) |
| `glossary.md` | What do domain terms mean? |
| `roadmap.md` | Where is it going? |

## Update rules

- `CONTEXT.md` is updated by the agent whenever something important changes.
- The rest update at milestones: releases, refactors, key decisions.
- Memory files are curated summaries, never dumps. If a file exceeds ~150 lines, prune it.
