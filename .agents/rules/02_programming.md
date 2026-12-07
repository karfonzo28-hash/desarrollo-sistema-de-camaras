---
id: "02_programming"
title: "Programming Standards"
scope: global
applies_to: all
priority: 1
version: 0.1.0
---

# Programming Standards

## Language

- Identifiers, functions, and commit messages: **English**.
- Comment language: ask the user once per project; default to English.

## Code quality

- Explicit > clever. If a reviewer needs more than 30 seconds to understand a line, rewrite it.
- Functions do one thing. Extract when a function mixes concerns.
- No dead code, no commented-out blocks left behind.
- Handle errors at boundaries (I/O, user input, network); fail loudly during development.

## Structure

- Flag any file over 300 lines as refactor debt.
- Do not introduce a dependency for something the standard library does well.

## Before closing any task

- Run or test the change (or state explicitly why it was not possible).
- Report affected files and known limitations.
