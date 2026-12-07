---
id: "handoff"
title: "Result Contract Protocol"
version: 0.1.0
---

# Handoff — result contracts between phases

Between phases (and from any subagent back to the orchestrating agent) state travels as a **structured contract, never free prose**. Free text loses exactly the information the next phase needs.

## The contract

```markdown
## Handoff: [phase or subagent task]

- **Status:** complete | partial | blocked
- **Produced:** [what exists now that didn't before — with artifact paths]
- **Decisions made:** [choices taken and the one-line reason each]
- **Risks identified:** [what could bite later]
- **Open questions:** [what the next phase must resolve — empty list means truly none]
- **Next phase needs:** [the exact inputs the next step should read]
```

## Rules

- `Status: partial` or `blocked` MUST say what's missing and why — a blocked handoff with no blocker named is a contradiction.
- Decisions with architectural weight also go to `memory/decisions.md` or an ADR — the handoff is transport, not archive.
- A handoff nobody could act on without asking questions is a failed handoff — rewrite it.
- Subagent handoffs are verified by the receiver before integration (`delegation.md`): trust the format, check the content.
