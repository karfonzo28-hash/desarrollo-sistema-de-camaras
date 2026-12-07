---
id: "memory-init"
title: "Memory Init"
trigger: "memory/ files are missing or still unfilled templates"
uses_rules: [00_core, 01_analysis]
version: 0.1.0
---

# Workflow: Memory Init

Bootstrap the project's memory: **infer what the repo can prove, interview the human for what it can't.** Never invent.

## 1. Detect state

- Check `memory/CONTEXT.md`: if it has real content (no `[placeholders]`), **STOP** — memory exists; suggest a review instead of re-init.
- If partially filled, only complete the gaps — never overwrite what the human wrote.

## 2. Harvest evidence (cheap sources only — no deep code reading)

In this order:

1. `GRAPH_REPORT.md` / `graph.json` (Graphify output, in `graphify-out/` or repo root) — modules, dependencies, hotspots. **Best source; use it if it exists.** Check freshness first: compare its date against the latest commit/file changes; if stale, say so and suggest regenerating before relying on it.
2. Dependency manifests: `pyproject.toml`, `requirements.txt`, `package.json` — the real stack.
3. Folder tree, top 2 levels only.
4. Existing `README.md`, if any.

*Output:* evidence notes. Anything not backed by evidence is marked `[ASSUMED]`.

## 3. Draft the inferable files

- `architecture.md` + `modules.md` ← graph report (components, who depends on whom)
- `CONTEXT.md` → Architecture snapshot, Modules, Key dependencies ← evidence
- `conventions.md` ← observed naming/structure patterns, marked `[ASSUMED]` until confirmed

## 4. Interview the human (max 5 questions, one batch)

Ask ONLY what evidence cannot answer:

1. **Objective** — what is this project for, and for whom?
2. **Current focus** — what are you working on right now? What must I not touch?
3. **Known gotchas** — anything that looks like a bug but isn't? Fragile areas?
4. **Conventions** — confirm or correct the `[ASSUMED]` items from step 3.
5. **Direction** — next milestone? (seeds `roadmap.md`)

**STOP:** wait for answers. Do not fill Objective, Current focus, or Known issues with guesses — an empty field is better than a false one.

## 5. Write and confirm

- Fill all 7 memory files with evidence + answers. Remove resolved `[ASSUMED]` marks.
- Show the human a 10-line summary of what was written; apply corrections.

## 6. Close

- Report: files written, what was inferred vs. asked, remaining gaps.
- Remind: memory updates at milestones from now on (`CONTEXT.md` continuously).
