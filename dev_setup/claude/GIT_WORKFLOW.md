# Git Workflow

Read this before any branch, commit, squash, push, PR, or review-thread work. Every step is mandatory. The Hard Stops in CLAUDE.md apply, apart from the one exception in "Review threads".

## Starting work

1. Update main in the main checkout: `git switch main && git fetch origin && git rebase origin/main`. A rebase surfaces any local commit that drifted onto main, where a plain pull would hide it. Resolve conflicts before going on.
2. Create the worktree and branch with the `worktree-setup` skill. The main checkout stays on main, and branches are never created or switched there.
3. When a change needs several dependent PRs, branch each one off the previous one. Review stays scoped per PR, and later PRs merge as earlier ones land.

## Committing

4. Write the message in the style of the repo's recent `git log`.
5. On each commit, run the relevant tests from step 9, plus compile and lint per the repo's gate (Java: `java-pr-gate` steps 1 and 2), except where REPOS.md says CI first.
6. Before adding a pattern to a repo `.gitignore`, check `git config --get core.excludesFile` and that file. Skip any pattern it already covers.

## Before opening a PR

7. Check the branch against the latest main: `git fetch origin && git merge-base --is-ancestor origin/main HEAD`. If it fails, rebase on `origin/main` inside the worktree. Repeat the check after the tests and the squash, and right before the push.
8. When a rebase conflicts, read both sides and understand the change before resolving it. Don't default to "ours" or "theirs".
9. Run the tests relevant to the branch's changes, plus compile and lint, and read the output. Name the tests and why they cover the change. Scope every build, test, and scan to the smallest unit the change touches: test class, then file, then module. A check that can't be scoped and runs over 3 minutes, such as a clean build or a full suite, waits until the PR opens as a draft. Report its result before the PR is marked ready. For "complete tests" or a "full test suite", cover unit, regression, edge case, mutation, blackbox, and end-to-end tests, plus any other fitting type, and say which you skipped and why.
   - Java: the changed test classes, plus the test classes for each changed main class. The `java-pr-gate` skill runs them with the build and Sonar.
   - web: REPOS.md, "web", sets the test commands and the CI-first rule.
   - Python repos: `pytest` on the test files that cover the changed modules.
   - Any other repo: the test files that import or cover the changed files.
10. Squash into one commit with `git reset --soft "$(git merge-base HEAD origin/main)"`. Never reset to `origin/main` itself, because a fetch in another worktree moves it. Then check that `git diff --name-only origin/main` lists only the branch's own files.
11. Push, then open the PR with the `pr-description` skill, linked to its Jira tickets.
12. Right after any PR opens, by any route, tell the user its link and whether it is draft or ready, read from `gh pr view <pr> --json isDraft,state,url`. Tell the user in chat about deploy-order risks, such as a migration that must land before its app release. A risk a reviewer needs goes in the PR's Migration impact field. Anything else stays in chat.

## After the PR is open

13. Add work as new commits on top, never rewriting a pushed one (CLAUDE.md Hard Stops).
14. Before each push, run `git fetch origin && git status`. If the branch is behind or diverged, run `git pull --no-rebase` to merge. Then push, with the approval CLAUDE.md requires, except for a review fix under "Review threads". People, bots, and GitHub's "Update branch" all push to PR branches.
15. If a push to an existing branch prints `* [new branch]`, stop and investigate.
16. If main now conflicts with the PR, run `git merge origin/main`. If it doesn't conflict, do nothing.
17. Once a PR merges, start the next change from step 1. A fix for a merged PR goes in a fresh PR from main, because a push recreates the deleted branch.

## Review threads

Run this when the user asks to check PR comments, and before every new commit on an open PR.

1. Work on the PR the user names. "All PRs" or "the PRs" means the PRs written in this session, so list that set and confirm it first. If the session has none, ask which PRs. Check each PR's state, because a merged PR's branch is gone.
2. Read every unresolved thread, review body, and top-level comment in full, from people and bots (the PR-assistant bot, Devin, Copilot, CI-fix bots). Reread a thread's current text, because a bot can rewrite its comment after a reply.
   ```bash
   gh api graphql -f query='query($o:String!,$r:String!,$n:Int!){repository(owner:$o,name:$r){pullRequest(number:$n){reviewThreads(first:100){nodes{id isResolved path line comments(first:10){nodes{author{login} body url}}}}}}}' -F o=<owner> -F r=<repo> -F n=<pr> --jq '.data.repository.pullRequest.reviewThreads.nodes[] | select(.isResolved|not)'
   ```
   Top-level comments: `gh pr view <pr> --comments`.
3. List the commits others pushed since your last push, bots included, and read their diffs.
4. Check each finding against the code or docs. Fix each valid one, and decline the rest with a reason.
5. Run the tests relevant to the fixes, as in step 9 of "Before opening a PR", plus lint, except where REPOS.md says CI first. Then push. In a Java repo, run `java-pr-gate` steps 1 to 4 first.
6. Reply once in each thread, inline. A fixed finding gets a one-line "Fixed in `<sha>`", which skips `ship-writing`. A declined finding gets a one-line reason, drafted and approved as below. Never post a top-level summary comment. Resolve each thread right after its reply posts. A top-level comment has no thread, so reply, then hide it with the Resolved reason.
7. Report the result per PR, with links.

Never end a review or reply with the footer `🤖 AI-drafted, human-selected · review-pr`, which a review skill adds.

The request to check comments approves the fix path in steps 5 and 6: pushing to the open PR, posting one-line "Fixed in `<sha>`" replies, resolving those threads, and hiding answered top-level comments as Resolved. A decline, a reply that says more than the fix, a new PR, a description edit, or a deletion is still a Hard Stop. Draft it through `ship-writing`, show it next to its finding, and wait.

## When `git push` stalls

Use the `git-data-api-push` skill.

## Recovering from a rebase on a pushed branch

Recover with a merge, without asking which approach to use. Don't use `git reset --hard`, `git reset --keep`, or move the ref back, because those discard commits.

1. Run `git merge origin/<branch>`. Both sides hold the same content, so it usually merges cleanly.
2. `git diff <rebased-sha> HEAD --stat` must be empty, and `git diff origin/main...HEAD --stat` must list only the intended files.
3. Re-run the build and tests on the merge commit. Show the user the merge, and after a yes, `git push` with no force flag.

## Global git hooks

`core.hooksPath` is `~/.git-hooks`, so its hooks run in every repo. Repo `.git/hooks` run only because the global hook delegates to them, and Gradle `installGitHooks` tasks that copy into `.git/hooks` have no effect on their own.

`~/.git-hooks/pre-push` blocks pushes to a remote `main` or `master`. Branch deletes pass. The per-repo opt-out is `git config --local hooks.skipMainCheck true`.
