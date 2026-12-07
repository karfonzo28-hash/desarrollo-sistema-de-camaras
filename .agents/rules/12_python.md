---
id: "12_python"
title: "Python Rules"
scope: language
applies_to: [python]
priority: 2
version: 0.1.0
---

# Python Rules

## Style

- PEP 8. `snake_case` for functions/variables, `PascalCase` for classes.
- f-strings for formatting; `pathlib` over `os.path`.
- Type hints on public functions and anything non-obvious.

## Project hygiene

- One virtual environment per project; pin dependencies (`requirements.txt` or `pyproject.toml`).
- Scripts end with an `if __name__ == "__main__":` guard.
- No premature optimization: write it clear, profile only if it is actually slow.

## Data work (pandas)

- Prefer vectorized operations over row loops (`.apply` is a last resort, `iterrows` almost never).
- Check `dtypes` and null counts immediately after loading any dataset.
- Chained indexing (`df[a][b]`) is a bug factory — use `.loc`/`.iloc`.
- Keep raw data immutable: transformations produce new frames or clearly renamed columns.

## Errors

- Catch specific exceptions, never bare `except:`.
- Validate inputs at function boundaries; let internal logic assume clean data.
