---
id: "08_security"
title: "Security Rules"
scope: domain
applies_to: [security]
priority: 2
version: 0.1.0
---

# Security Rules

Defensive baseline for everyday development. Security debt is invisible until it is catastrophic — these rules keep the cheap mistakes from becoming the expensive ones.

## Secrets

- **Never** hardcode credentials, API keys, or tokens. Environment variables or a secrets manager, always.
- Config files with real values (`.env`, `secrets.toml`, service-account JSON) go in `.gitignore` **before** the first commit.
- A leaked secret is compromised even after deletion — git history keeps it. The fix is **rotate the key**, not delete the line.
- Never print secrets in logs, error messages, or agent output. Redact by default.

## Untrusted input

Everything from outside the process is untrusted: user forms, URL params, uploaded files, third-party API responses, and CSVs from a colleague.

- **Validate at the boundary**: type, range, length, allowed values. Reject early with a clear error.
- **SQL**: parameterized queries only. String concatenation with input is SQL injection, no exceptions (rule `11_sql`).
- **HTML**: escape anything interpolated into markup. In Streamlit/Jinja/React, `unsafe_allow_html` / `dangerouslySetInnerHTML` require a written justification and a guarantee the content isn't user-controlled.
- **Shell / filesystem**: never build commands from input; never join user strings into paths without normalizing (`../` escapes the directory you meant).
- **Deserialization**: never `pickle.load` / `eval` data you didn't create.

## Latent vs. active risk

A pattern that isn't exploitable *today* because the data source is trusted is still a finding — the source may change tomorrow. Report it, say why it's latent, and note the change that would make it live. (This is exactly the XSS-shaped case in a dashboard fed by a trusted API.)

## Dependencies

- Pin versions; unpinned installs are silent supply-chain risk.
- Check a new dependency before adding it: maintained? sane download count? does the stdlib already do this?
- Update deliberately; don't run outdated packages with known advisories forever.

## Data handling

- Collect the minimum personal data the feature needs; don't log it "just in case".
- Encrypt sensitive data in transit (HTTPS, never plain HTTP for credentials) and at rest when the storage isn't already protected.
- Sample data in tests and docs must be synthetic — never real customer records.

## Errors and permissions

- Error messages to users: generic. Details go to internal logs, not to the screen (stack traces are reconnaissance).
- Least privilege: database users, API tokens, and file permissions get the narrowest scope that works.
- Destructive operations (delete, drop, overwrite, mass update) require explicit human confirmation — an agent never runs them unprompted.

## Reporting

Security findings are **blockers** by default (`workflows/audit.md` severities). If you're unsure whether something is exploitable, report it as a question rather than staying silent — silence is the only unacceptable option.
