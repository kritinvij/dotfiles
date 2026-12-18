---
name: java-pr-gate
description: "Java push and PR gate: format, build without the full suite, the relevant JUnit and integration tests, the full local Sonar scan, and the auto-review pass from reusable-gha-workflows. Run before every push and PR in a repo with build.gradle or settings.gradle when Java or build files changed."
type: process
---

**When this applies:** the repo has `build.gradle` or `settings.gradle`, and `.java` or build files changed. Run steps 1 to 4 before every push. Add step 5 before creating a PR. `~/.claude/JAVA.md` holds the environment. `~/.claude/GIT_WORKFLOW.md` holds the branch and PR steps, and step 9 there defines the relevant tests.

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

Run the `SonarQube:sonar-local-check` skill on the repo root. It runs a full `./gradlew sonar` scan against a local SonarQube server with the repo's SonarCloud profile, so it matches what SonarCloud reports on the PR.

- Exit 0 means no new issues. Exit 1 lists new issues as `path:line rule severity message`. Fix each one, or say why it stays, then rerun.
- Exit 2 is a setup error. It needs Rancher Desktop running with `docker info` passing, and `SONARQUBE_TOKEN` exported in `~/.zshrc`.

## 4. Record the check

The `sonar-before-pr.sh` hook blocks `gh pr create` until the check is recorded for HEAD. After an exit-0 run, record it with `python3 ~/.claude/scripts/sonar_run.py --mark <repo>`. A new commit needs a new record.

## 5. Auto-review pass, before creating a PR

```bash
claude-pr-review-fetch
```

It prints three docs from `<org>/<review-prompts-repo>`: the Java PR auto-review prompt, Java best practices, and the security review. If one can't be fetched, warn, skip it, and continue.

Review `git diff origin/main...HEAD` against all three, the way the CI auto-review bot will. Repeat until clean, at most 3 rounds:

- Fix each finding, or document why it stays.
- If a finding recurs after you addressed it, treat it as a deliberate choice and document it in the PR description.
- After code changes, rerun steps 1 to 4 for the touched files only.
