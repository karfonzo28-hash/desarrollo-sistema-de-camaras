---
id: "audit"
title: "Project Audit"
trigger: "Assess the health of a project or module — no changes requested yet"
uses_rules: [00_core, 01_analysis, 02_programming, 06_testing, 08_security]
version: 0.1.0
---

# Workflow: Audit

An audit **finds and reports**; it does not fix. Resist every urge to patch while reading — findings go to the report, fixes wait for approval.

## 1. Declare the scope

- What's in: whole repo, one module, security only, repo hygiene only?
- **STOP:** if "audit this" is unqualified, state the scope you're assuming and what you're leaving out — then proceed. A silent scope is how audits become infinite.

## 2. Load context (memory → graph → code)

- `memory/CONTEXT.md` (*Known issues* first — documented gotchas are not findings), then `architecture.md` / `modules.md`.
- Graph query for structure and hotspots; only then read source.
- *Output:* what the project CLAIMS to be — the baseline you'll compare reality against.

## 3. Sweep, in this order (cheap signals first)

1. **Repo hygiene**: what's tracked that shouldn't be (generated data, caches, secrets), `.gitignore` gaps, stale paths in docs.
2. **Contradictions**: does the code match what memory/docs claim? Documented-as-ignored files that are actually committed. This is where the best findings hide.
3. **Correctness risks**: error handling, boundaries, data traps (rule `07_debugging` order), silent failures.
4. **Tests**: do they exist, do they run, do they assert behavior? Run them — that's evidence, not opinion.
5. **Maintainability**: files/functions over 300 lines, duplication, mixed concerns (rule `02_programming`).
6. **Security**: run `checklists/security.md` (rule `08_security`) — secrets in repo or history, unescaped interpolation, unvalidated input, dependency risk. Flag latent risks even if not currently exploitable — say why they're latent and what change would make them live.

## 4. Rank findings by severity

- **Blockers** — data loss, secrets, security, broken behavior. Fix soon, with a concrete suggestion.
- **Suggestions** — maintainability and design debt. Owner decides priority.
- **Nits** — minor duplication, cosmetics. Never framed as urgent.

Every finding: what, where (file:line), why it matters, and a proposed fix. A finding without a location is a rumor.

## 5. Declare what was NOT audited

Mandatory section. Anything skipped, unreachable (no environment, no credentials), or out of declared scope — with the reason. **An audit that hides its blind spots is worse than no audit** (rule `00_core`: never assume, never invent).

## 6. Close

- Verdict in one line: is this project healthy for its stage?
- Offer next steps, ranked — do not execute them without approval.
- Findings that reveal patterns worth remembering → `memory/CONTEXT.md` *Known issues*; debt accepted for later → `memory/roadmap.md`.
