---
name: worktree-setup
description: Create and initialize a git worktree for branch work. Required before any branch creation or switching. Never create branches in the main checkout.
type: process
---

**When this applies:** starting any work that requires a new branch or switching branches.

## Rules

- The main checkout stays on `main`. Its only git writes are the update in `~/.claude/GIT_WORKFLOW.md` step 1.
- Never create a branch with `git checkout -b` or `git switch -c` there. `git worktree add -b` below is the one way to create a branch.

## Setup

```bash
# From main checkout
git worktree add .worktrees/<branch-name> -b <branch-name>
cd .worktrees/<branch-name>

# The global excludesFile already ignores .worktrees/; add it only if git doesn't ignore it yet
git check-ignore -q .worktrees/ || echo ".worktrees/" >> "$(git config --get core.excludesFile)"
```

Branch name format: `<type>/<jira-ticket>-<short-description>`, lowercase with hyphens. Include the ticket when one exists, and keep the description under 40 characters. The worktree directory matches the branch name.

## Before Starting Code Changes

From the worktree, sync with upstream:

```bash
git fetch origin && git rebase origin/main
```
