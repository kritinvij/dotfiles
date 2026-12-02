---
name: java-pr-gate
description: "Java push and PR gate: format, build without the full suite, the relevant JUnit and integration tests, the local Sonar check, the auto-review pass from reusable-gha-workflows, and SonarCloud after the push. Run before every push and PR in a repo with build.gradle or settings.gradle when Java or build files changed."
type: process
---

**When this applies:** the repo has `build.gradle` or `settings.gradle`, and `.java` or build files changed. Run steps 1 to 4 before every push. Add step 5 before creating a PR, and step 6 after every push. `~/.claude/JAVA.md` holds the environment. `~/.claude/GIT_WORKFLOW.md` holds the branch and PR steps, and step 9 there defines the relevant tests.

Never push until steps 1 to 4 pass.

## 1. Format and build

```bash
./gradlew spotlessApply
./gradlew build -x test
```

That covers the compile, checkstyle, and spotlessCheck without the full suite. Don't run `claude-gradle-gate`, because it runs every test.

## 2. Relevant tests

Start Rancher Desktop first, because the tests use Testcontainers. Then run only the relevant test classes, as GIT_WORKFLOW.md step 9 defines them.

```bash
./gradlew test --tests '<FullyQualifiedTestClass>'
```

`./gradlew build` skips a separate `integrationTest` task. In a repo that registers one, run `./gradlew integrationTest --tests '<Class>'` for the relevant classes. Run more of that task only when the change reaches shared test setup. Report which classes ran and why they cover the change.

## 3. Local Sonar check

Run `analyze_code_snippet` from the `SonarQube` MCP server on every Java file in the PR's diff: `git diff --name-only origin/main...HEAD -- '*.java'`. That includes test files and files whose only change is a deletion, not just the files this push touches.

- Send each file's full text as `codeSnippet` and its repo-relative path as `filePath`. Pass `language: java`, `scope: MAIN` or `TEST`, and `projectKey: <org>_<repo-name>`.
- Hand the per-file runs to a sonnet sub-agent, with the file list and the changed line ranges from `git diff -U0 origin/main...HEAD`.
- Fix each finding on the PR's changed lines, or say why you skipped it. Ignore S1598.
- Snippet mode can't see `package-info` null annotations, so step 6 must confirm null-contract rules.
- A call can return "Server initialization is taking longer than expected" while the analyzers load. Rerun those files.

The MCP server runs as a Docker container. It needs Rancher Desktop running with `docker info` passing, and `SONARQUBE_TOKEN` exported in `~/.zshrc`. The active context is `default`, which reaches Rancher's engine. `claude mcp list` must show `SonarQube` as connected. The plugin mounts only the directory the session started in, so a repo outside it needs a session started at its root.

A session caches a failed connection for 15 minutes, even after Docker comes back. Then run the fallback from the repo, which starts the same pinned image: `python3 ~/.claude/scripts/sonar_run.py <repo> <org>_<repo-name>`.

## 4. Record the check

The `sonar-before-pr.sh` hook blocks `gh pr create` until the check is recorded for HEAD. A full fallback run records it. After an MCP run, record it with `python3 ~/.claude/scripts/sonar_run.py --mark <repo>`. A new commit needs a new record.

## 5. Auto-review pass, before creating a PR

```bash
claude-pr-review-fetch
```

It prints three docs from `<org>/<review-prompts-repo>`: the Java PR auto-review prompt, Java best practices, and the security review. If one can't be fetched, warn, skip it, and continue.

Review `git diff origin/main...HEAD` against all three, the way the CI auto-review bot will. Repeat until clean, at most 3 rounds:

- Fix each finding, or document why it stays.
- If a finding recurs after you addressed it, treat it as a deliberate choice and document it in the PR description.
- After code changes, rerun steps 1 to 4 for the touched files only.

## 6. SonarCloud, after every push

The local check misses rules SonarCloud applies, such as S5778, S5838, S5853, and S2589. Wait for the SonarCloud check to finish. Then query `search_sonar_issues_in_projects` with the PR's `pullRequest` key and `issueStatuses: OPEN, CONFIRMED`.

Fix every open issue on the PR's lines before replying "Fixed", resolving a thread, or reporting the push as done.
