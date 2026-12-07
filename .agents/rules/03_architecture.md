---
id: "03_architecture"
title: "Architecture Rules"
scope: domain
applies_to: [architecture]
priority: 2
version: 0.2.1
---

# Architecture Rules

Architecture is a **response to a problem**, never a starting decoration. Too much structure drowns the reader in ceremony; too little drowns them in coupling.

## Selection protocol (mandatory)

**If the user names an architecture** (e.g. "build this hexagonal"): obey it. State once, in one line, whether the assessment agrees — then follow the chosen one without further debate. The user's call wins.

**If the user does NOT name one**: assess and recommend before writing structure.

1. Read the signals: number of I/O paths, presence of real business rules, expected lifespan, team size, existing shape (`memory/architecture.md`).
2. Recommend ONE level with two or three reasons tied to those signals.
3. Name the level you'd escalate to and the signal that would trigger it.
4. Wait for confirmation before restructuring anything that already exists.

Once chosen, the architecture is a contract: record it in `memory/architecture.md` + an ADR (`.aief/templates/adr.md`), and respect its boundaries in every later change.

## The four levels

### 1. Script

```text
project/
├── main.py
└── data/
```

**Use when:** one purpose, linear flow, exploration or a one-off utility.
**Strength:** zero indirection — the whole thing fits in your head.
**Escalate when:** a second consumer appears, or a file passes ~300 lines.

### 2. Modular

```text
src/
├── extractor.py     # gets data
├── transform.py     # reshapes it
└── app.py           # presents it
```

**Use when:** several clear responsibilities, a single I/O path. Most data projects and dashboards live here happily.
**Strength:** cheap to navigate; each file has one job.
**Escalate when:** business logic starts tangling with I/O, or you can't test logic without hitting the network/DB.

### 3. Layered

```text
src/
├── presentation/    # UI, API routes, CLI
├── logic/           # business rules
└── data/            # DB access, external APIs
```

**Rule of dependency:** presentation → logic → data. Never upward, never skipping.
**Use when:** logic is worth protecting from UI and storage changes; a team touches different layers.
**Strength:** clear seams; logic survives a UI or database rewrite.
**Escalate when:** you need to swap or multiply adapters (API + CLI + queue), or logic still imports the DB driver.

### 4. Hexagonal (ports and adapters)

```text
src/
├── domain/          # business rules — imports NOTHING external
│   ├── models.py
│   └── services.py
├── ports/           # interfaces the domain declares
│   └── repositories.py
└── adapters/        # concrete implementations
    ├── http/
    ├── postgres/
    └── cli/
```

```text
        HTTP adapter ─┐                 ┌─ Postgres adapter
        CLI adapter  ─┼─▶ [ port ] ▶ DOMAIN ◀ [ port ] ─┼─ File adapter
        Queue adapter ┘                 └─ API-client adapter
```

**The one rule that matters:** adapters depend on the domain; the domain depends on nobody. If a domain file imports `requests`, `pandas`, or your ORM, the architecture is already broken.
**Use when:** real business rules + multiple I/O paths + logic that must be testable without infrastructure.
**Strength:** domain testable with zero infrastructure; swapping Postgres for SQLite, or adding a CLI beside the API, touches adapters only.
**Cost:** more files, one indirection layer, a team that must understand it.

## When hexagonal does NOT apply

- **No business rules** — an ETL that fetches, reshapes and saves has flow, not domain. Modular is enough.
- **A single I/O path** with no plan for a second — ports abstract a variability that doesn't exist.
- **Exploratory analysis / notebooks** — architecture there is friction against the goal, which is the decision (rule `10_data_science`).
- **Small dashboards and utilities** — if the whole thing fits in your head, layering makes it harder.

Honest test: *name the second adapter you'd plug in.* If you can't, you don't need ports yet.

## Migrating between levels

Never rewrite from scratch. Follow `workflows/refactor.md`: characterization tests first, then behavior-preserving steps — typically (1) isolate pure logic into functions with no I/O, (2) push I/O to the edges, (3) introduce interfaces once a second implementation actually exists.

Architecture without a written *why* becomes cargo cult in six months.
