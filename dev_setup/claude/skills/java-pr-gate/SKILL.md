---
name: java-pr-gate
description: "Java push and PR gate: format and build only the changed Gradle modules, run the relevant JUnit and integration tests, the local Sonar scan, and the auto-review pass from reusable-gha-workflows. Run before every push and PR in a repo with build.gradle or settings.gradle when Java or build files changed."
type: process
---

**When this applies:** the repo has `build.gradle` or `settings.gradle`, and `.java` or build files changed. Run steps 1 to 4 before every push. Add step 5 before creating a PR. `~/.claude/JAVA.md` holds the environment. `~/.claude/GIT_WORKFLOW.md` holds the branch and PR steps, and step 9 there defines the relevant tests.

Never push until steps 1 and 2 pass. Steps 3 and 4 must pass before the PR is marked ready.

## Keep every step small

Each Gradle call targets the smallest unit the change touches: a test class, then a module. Never run `clean`, an unscoped `./gradlew test`, or `claude-gradle-gate`, which runs every test. Never run an unscoped `./gradlew build`, except `./gradlew spotlessApply build -x test` for a root build-file change in step 1. A clean build is needed only when the build cache is stale, such as after a Gradle or plugin upgrade.

GIT_WORKFLOW.md step 9 holds the rule for a step that can't be scoped and runs over 3 minutes.

## 1. Format and build the changed modules

This step is also the compile and lint that GIT_WORKFLOW.md step 5 requires on each commit.

Find the changed modules. Each changed file belongs to the nearest directory above it that holds a `build.gradle`. A file with no module directory above it maps to the root project.

```bash
git diff --name-only origin/main...HEAD
./gradlew projects -q   # lists module paths, such as :app or :lib:core
```

Then, for each changed module:

```bash
./gradlew :<module>:spotlessApply :<module>:build -x test
```

`:<module>:build -x test` compiles the module and the modules it depends on, and runs its checkstyle and spotlessCheck. A change to the root build files, `settings.gradle`, `buildSrc`, or a convention plugin can affect every module. In that case run `./gradlew spotlessApply build -x test`.

## 2. Relevant tests

Rancher Desktop must be running (ENV.md), because the tests use Testcontainers. Then run only the relevant test classes, as GIT_WORKFLOW.md step 9 defines them, inside their own module.

```bash
./gradlew :<module>:test --tests '<FullyQualifiedTestClass>'
```

An unscoped `test --tests` applies the filter in every module, and a module with no match fails with "No tests found". `build` skips a separate `integrationTest` task. In a repo that registers one, run `./gradlew :<module>:integrationTest --tests '<Class>'` for the relevant classes. Run more of that task only when the change reaches shared test setup. Report which classes ran and why they cover the change.

## 3. Local Sonar check

Run the `SonarQube:sonar-local-check` skill on the repo root as a background command, so step 5 runs while it scans. It runs a full `./gradlew sonar` scan against a local SonarQube server with the repo's SonarCloud profile, so it matches what SonarCloud reports on the PR. A warm run takes about 2 minutes, and a cold Gradle cache can take 5.

- Exit 0 means no new issues. Exit 1 lists new issues as `path:line rule severity message`. Fix each one, or say why it stays, then rerun.
- Exit 2 is a setup error. It needs Rancher Desktop running (ENV.md) and `SONARQUBE_TOKEN` exported in `~/.zshrc`.

If the scan is still running when the PR is otherwise ready, open it as a draft and let the scan finish. Fix any new issue in a new commit.

## 4. Record the check

The `sonar-before-pr.sh` hook blocks a non-draft `gh pr create`, and `gh pr ready`, until the check is recorded for HEAD. After an exit-0 run, record it with `python3 ~/.claude/scripts/sonar_run.py --mark <repo>`. A new commit needs a new record.

## 5. Auto-review pass, before creating a PR

```bash
claude-pr-review-fetch
```

It prints three docs from `<org>/<review-prompts-repo>`: the Java PR auto-review prompt, Java best practices, and the security review. If one can't be fetched, warn, skip it, and continue.

Review `git diff origin/main...HEAD` against all three, the way the CI auto-review bot will. Repeat until clean, at most 3 rounds:

- Fix each finding, or document why it stays.
- If a finding recurs after you addressed it, treat it as a deliberate choice and document it in the PR description.
- After code changes, rerun steps 1 to 4 for the touched modules and test classes only.
