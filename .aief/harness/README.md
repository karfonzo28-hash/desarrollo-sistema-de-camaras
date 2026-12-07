# Harness

The operational layer that wraps the agent. Where **rules** say *how to behave* and **workflows** say *what to do per task type*, the harness governs **the engagement itself**: how tasks are routed, how work moves through phases, where truth lives, and what "done" means.

Core principle (inherited from agent-harness architecture): **separate control from execution, and never let the chat be the source of truth.**

## The 6 protocols

| File | Governs |
| --- | --- |
| `delegation.md` | Routing: how much ceremony a task deserves (inline / subagent / full-flow) |
| `phases.md` | The mandatory phase DAG for full-flow tasks |
| `handoff.md` | Result contracts between phases — structured state, not prose |
| `artifacts.md` | The artifact store: phase outputs persisted to disk |
| `verify.md` | Evidence-based verification — no "done" without proof |
| `session.md` | Session continuity: state survives the chat window |

## How it activates

The agent contract (CLAUDE.md / GEMINI.md / AGENTS.md) binds the agent to these protocols. On task arrival the agent declares a route (`delegation.md`); full-flow tasks traverse `phases.md` writing artifacts and handoffs; every task closes through `verify.md`; every session closes through `session.md`.

## Deliberately out of scope

Model routing, permission security, MCP tool injection, backups — these are **platform responsibilities** (Claude Code, Antigravity, Gemini CLI already provide them). AIEF does not reimplement its host. Documented here so nobody "adds them later" without reading this line first.
