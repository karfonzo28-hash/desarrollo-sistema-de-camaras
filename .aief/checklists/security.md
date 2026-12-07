# Checklist: Security — run before shipping anything that handles input, data, or credentials

## Secrets

- [ ] No credentials, keys, or tokens hardcoded in source
- [ ] `.env` / secrets files are gitignored — and were never committed (check history, not just working tree)
- [ ] Secrets absent from logs, error messages, and console output

## Input handling

- [ ] Every external input validated at the boundary: type, range, length, allowed values
- [ ] SQL parameterized — zero string concatenation with input
- [ ] HTML/markup interpolation escaped, or `unsafe_allow_html`-style flags justified in writing with a trusted-source guarantee
- [ ] No shell commands or file paths built from raw input
- [ ] No `eval` / `pickle.load` on data from outside

## Dependencies

- [ ] New dependencies pinned and justified (stdlib checked first)
- [ ] No known-vulnerable versions knowingly left in place

## Data

- [ ] Only the minimum personal data collected; none logged casually
- [ ] Credentials and sensitive data travel over HTTPS
- [ ] Test fixtures and docs use synthetic data, never real records

## Operations

- [ ] User-facing errors are generic; details only in internal logs
- [ ] Tokens, DB users, and file permissions scoped to least privilege
- [ ] Destructive operations gated behind explicit human confirmation

## Reporting

- [ ] Latent risks (not exploitable today, but one change away) reported with the triggering condition named
