---
name: worktree-setup
description: Create and initialize a git worktree for branch work. Required before any branch creation or switching. Never create branches in the main checkout.
type: process
---

**When this applies:** starting any work that requires a new branch or switching branches.

The main checkout stays on main, and `git worktree add -b` below is the one way to create a branch. `~/.claude/GIT_WORKFLOW.md` steps 1 and 7 hold the update and sync steps.

## Setup

The location is `.worktrees/` in the main checkout, unless REPOS.md names another for that repo.

```bash
# From main checkout
git worktree add <location>/<branch-name> -b <branch-name>
cd <location>/<branch-name>
```

Branch name format: `<type>/<jira-ticket>-<short-description>`, lowercase with hyphens. Include the ticket when one exists, and keep the description under 40 characters. The worktree directory matches the branch name.
