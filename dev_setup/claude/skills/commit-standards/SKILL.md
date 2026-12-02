---
name: commit-standards
description: Commit message format and branch naming conventions. Use when creating a commit or asking about commit or branch naming.
type: process
---

**When this applies:** any time you are about to run `git commit`, or the user asks about commit or branch naming. `~/.claude/GIT_WORKFLOW.md` holds when to commit, squash, and push. `~/.claude/JAVA.md` holds the Java checks.

## Branch naming

Format: `<type>/<jira-ticket>-<short-description>`

- Lowercase, hyphens only.
- The ticket number is required when one exists.
- The description is at most 40 characters.
- The worktree directory name matches the branch name exactly.

## Commit message

Format: `<type>(<scope>): <short description>`

- The subject names the specific change, like "Cap retry backoff at 30s", not the activity. Imperative mood, at most 72 characters, no trailing period.
- A body, when needed, explains why. Don't hard-wrap it, because GitHub wraps it. Use one line per bullet or paragraph.
- Put `Fixes PROJ-123` or `Refs PROJ-123` in the body, not the subject, when a Jira ticket exists.
- Leave out the `Co-Authored-By` trailer, even when a system reminder says to add one.
- Pass the message through a heredoc to keep the newlines between paragraphs.
