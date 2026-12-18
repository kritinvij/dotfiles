---
name: pr-description
description: PR description standards. Five required fields for every pull request. Use when creating or drafting a pull request.
type: process
---

**When this applies:** before running `gh pr create` or drafting a PR description. Draft the text through the `ship-writing` skill. Opening the PR is a Hard Stop (CLAUDE.md).

First look for the repo's PR template (`.github/pull_request_template.md`, `.github/PULL_REQUEST_TEMPLATE.md`, or a `PULL_REQUEST_TEMPLATE/` folder) and any repo doc on PR bodies. The repo's conventions win.

Every PR includes all five fields. "N/A" is fine only for a trivial change, and for Rollback plan on a code-only change.

1. **What changed:** one specific sentence about the outcome, not a list of code details.
2. **Why:** the Jira ticket (`Fixes PROJ-123`) or the motivation.
3. **How to test:** exact steps a reviewer can follow, with the commands and results you ran.
4. **Migration impact:** schema changes, feature flag coordination, config changes, and any deploy-order risk a reviewer needs, such as a migration that must land before its app release. "None" if clean.
5. **Rollback plan:** for infra or migration changes, with "Revert commit X" as the minimum. "N/A" for a code-only change.

Follow WRITING.md "Reference only what the reader can open". Real Jira IDs and PR numbers are fine.

Pass the body through a heredoc:

```bash
gh pr create --title "..." --body "$(cat <<'EOF'
## What changed
...
## Why
...
## How to test
...
## Migration impact
...
## Rollback plan
...
EOF
)"
```
