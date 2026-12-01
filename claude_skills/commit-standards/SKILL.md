---
name: commit-standards
description: Commit message format, branch naming conventions, and Java build gate requirement before committing. Use when creating a commit or asking about commit/branch naming.
type: process
---

**When this applies:** any time you are about to run `git commit` or the user asks about commit or branch naming.

## Branch Naming

Format: `<type>/<jira-ticket>-<short-description>`

- Lowercase, hyphens only.
- Ticket number required when it exists.
- Description ≤40 chars.
- Worktree dir name matches branch name exactly.

## Commit Message

Format: `<type>(<scope>): <short description>`

- Imperative mood, ≤72 chars, no trailing period.
- Include `Fixes PROJ-XXXX` or `Refs PROJ-XXXX` in the commit **body** (not subject) when a Jira ticket exists.
- Pass via heredoc to avoid quoting issues.

## Before Pushing Java Changes

Do not run the gate on each commit. On a commit, run only the tests relevant to the change, plus a compile.

Run the gate once, right before a push, only when `.java` or build-affecting files (build.gradle, settings.gradle, etc.) changed:

```
./gradlew spotlessApply build   # or your repo's gate script
```

The gate applies spotless fixes, then runs `./gradlew build`, which covers test, checkstyle, and spotlessCheck. Never push until it passes.
