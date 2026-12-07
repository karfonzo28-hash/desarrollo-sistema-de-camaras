# Checklist: Testing — run before declaring test work done

## Coverage of what matters

- [ ] Every new public behavior has a test asserting the behavior (not the implementation)
- [ ] Boundaries probed: empty input, `None`/NULL, zero rows, first/last valid value and one past each end
- [ ] Error paths tested: invalid input produces the declared failure, not a silent pass
- [ ] Bug fix? The regression test exists and FAILS on the pre-fix code

## Determinism

- [ ] No real network, clock, randomness, or filesystem in unit tests — mocked at boundaries
- [ ] Integration tests (real I/O) are labeled and separated from the unit suite
- [ ] Suite passes twice in a row and in random order — no hidden inter-test coupling

## Quality

- [ ] Test names read as specifications: `test_<what>_<when>_<expected>`
- [ ] Shared setup lives in fixtures, not copy-paste
- [ ] No test was weakened (assertion removed/loosened) just to make it pass

## Honesty

- [ ] The closure report states exactly what was run and what was NOT
