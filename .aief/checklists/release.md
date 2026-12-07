# Checklist: Release — run before tagging a version

## Code

- [ ] Full test suite green on a clean checkout (not just "my machine")
- [ ] No debug leftovers: prints, hardcoded paths, commented-out blocks
- [ ] No secrets in the repo (keys, tokens, credentials) — check config files and history

## Version and history

- [ ] Version bumped consistently everywhere it's declared (e.g. `pyproject.toml`, `__init__.py`)
- [ ] `CHANGELOG.md` has an entry for this release: what changed, in user language
- [ ] All work committed; working tree clean (`git status`)

## Documentation

- [ ] README reflects current install/usage (commands actually work if copy-pasted)
- [ ] Docs/guides updated for anything this release changed
- [ ] `memory/` or control docs updated: ROADMAP checkboxes, DECISIONS for release-relevant choices

## Ship

- [ ] Annotated tag created: `git tag -a vX.Y.Z -m "..."`
- [ ] Pushed WITH the tag: `git push && git push origin vX.Y.Z`
- [ ] Post-release: verify the install path a new user would take (e.g. `pip install` from the repo)
